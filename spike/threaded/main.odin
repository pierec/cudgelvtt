// Threaded-transport spike: `ops` and `events` served by one blocking thread per connection over
// the product's core and store. See "Spike - Threaded transport" in spec/vtt-plan.md.
package main

import "base:runtime"
import "core:c/libc"
import "core:crypto"
import "core:encoding/json"
import "core:fmt"
import "core:mem"
import "core:net"
import "core:os"
import "core:reflect"
import "core:strconv"
import "core:strings"
import "core:sync"
import "core:sys/linux"
import "core:sys/posix"
import "core:thread"
import "core:time"

import "../../src/core"
import "../../src/store"
import "../../src/web"

SSE_MAX_QUEUED_BYTES :: 1 << 20
SSE_SEND_BLOCK_BYTES :: 64 * 1024
SSE_HEADING :: "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncache-control: no-cache\r\nconnection: close\r\n\r\n"
SSE_KEEPALIVE_FRAME :: ":ka\n\n"
SWEEP_INTERVAL :: 250 * time.Millisecond
STOP_POLL_INTERVAL :: 50 * time.Millisecond
SESSION_TTL_SECONDS :: 3600
LOAD_BUSY_TIMEOUT_MS :: 1000

App :: struct {
	chambers:      ^core.Chambers,
	secret:        []byte,
	write_timeout: time.Duration,
	keepalive:     time.Duration,
}

Stats :: struct {
	subscribers:      int,
	queued:           int,
	dropped_overflow: int,
	dropped_timeout:  int,
	chambers_loaded:  int,
}

// The core fills `queued` through the sink while it holds the chamber; the subscriber's own
// thread drains it to the socket. `wake` ends that thread's wait when there is something to send.
Stream :: struct {
	mutex:   sync.Mutex,
	queued:  [dynamic]byte,
	doomed:  bool,
	socket:  net.TCP_Socket,
	wake:    linux.Fd,
	scratch: strings.Builder,
}

Stream_End :: enum {
	disconnected,
	overflowed,
	stalled,
}

stats: Stats
stop_requested: bool

main :: proc() {
	if len(os.args) < 4 {
		fmt.eprintln("usage: spike-threaded <port> <data-dir> <chambers> [flush-seconds] [write-timeout-seconds] [keepalive-seconds] [idle-unload-seconds]")
		os.exit(2)
	}

	port := strconv.parse_int(os.args[1]) or_else 0
	chamber_count := strconv.parse_int(os.args[3]) or_else 1
	flush_seconds := number_argument(4, 1.0)

	chamber_store: store.Store
	store.store_init(&chamber_store, os.args[2])
	chamber_store.read_busy_timeout_ms = LOAD_BUSY_TIMEOUT_MS
	store.writer_start(&chamber_store, flush_seconds)

	residency := core.Residency {
		idle_unload         = seconds(number_argument(7, 900.0)),
		max_loaded_chambers = 64,
		max_loaded_bytes    = 512 << 20,
		clock               = time.now,
		report              = count_residency,
	}
	quotas := core.Quotas {
		objects_per_chamber     = 10000,
		op_payload_bytes        = 65536,
		subscribers_per_chamber = 32,
		chambers                = 1000,
	}

	chambers: core.Chambers
	if !core.chambers_init(&chambers, store.storage_port(&chamber_store), quotas, crypto.rand_bytes, residency) {
		fmt.eprintln("cannot read the data directory")
		os.exit(1)
	}
	core.sweep_start(&chambers, SWEEP_INTERVAL)

	secret := make([]byte, 32)
	crypto.rand_bytes(secret)

	app := App{&chambers, secret, seconds(number_argument(5, 5.0)), seconds(number_argument(6, 20.0))}
	for _ in 0 ..< chamber_count {
		announce_chamber(&app)
	}

	server := Server{handler = handle_request, user_data = &app}
	if err := listen(&server, net.Endpoint{net.IP4_Loopback, port}); err != nil {
		fmt.eprintln("cannot listen:", err)
		os.exit(1)
	}

	watch_stop_signals()
	fmt.println("listening", port)

	thread.create_and_start_with_poly_data(&server, serve)

	for !sync.atomic_load(&stop_requested) {
		time.sleep(STOP_POLL_INTERVAL)
	}

	ops_lost := store.writer_stop(&chamber_store)
	os.exit(1 if ops_lost > 0 else 0)
}

// Prints `chamber <id> <cookie>` so a probe can act as a member without the join route.
announce_chamber :: proc(app: ^App) {
	created, rejection := core.create_chamber(app.chambers)
	stored, outcome := core.find_chamber(app.chambers, created.id)
	client, join_rejection := core.join_chamber(app.chambers, stored, "Probe", created.obol)

	if rejection != .none || outcome != .loaded || join_rejection != .none {
		fmt.eprintln("cannot create a chamber")
		os.exit(1)
	}

	expires_at := time.to_unix_seconds(time.now()) + SESSION_TTL_SECONDS
	value := web.session_value(app.secret, client, expires_at, context.allocator)

	fmt.printfln("chamber %s %s%s=%s", created.id, web.SESSION_COOKIE_PREFIX, created.id, value)
}

count_residency :: proc(change: core.Residency_Change, chamber_id: string) {
	if change == .loaded {
		sync.atomic_add(&stats.chambers_loaded, 1)
	} else {
		sync.atomic_sub(&stats.chambers_loaded, 1)
	}
}

watch_stop_signals :: proc() {
	on_stop_signal :: proc "c" (_: i32) {
		sync.atomic_store(&stop_requested, true)
	}

	libc.signal(libc.SIGTERM, on_stop_signal)
	libc.signal(libc.SIGINT, on_stop_signal)
}

handle_request :: proc(user_data: rawptr, request: ^Request, response: ^Response) {
	app := (^App)(user_data)
	segments := strings.split(strings.trim_prefix(request.path, "/"), "/", context.temp_allocator)

	if request.method == "GET" && request.path == "/stats" {
		respond_stats(response)
		return
	}

	if len(segments) != 3 || segments[0] != "c" {
		respond_error(response, "not_found", 404)
		return
	}

	stored, outcome := core.find_chamber(app.chambers, segments[1], context.temp_allocator)
	switch outcome {
	case .loaded:

	case .unknown:
		respond_error(response, "unknown_chamber", 404)
		return

	case .failed:
		response.status, response.close = 500, true
		return
	}

	client, is_member := member_session(app, request, stored.id)
	if !is_member {
		respond_error(response, "invalid_session", 401)
		return
	}

	switch {
	case request.method == "POST" && segments[2] == "ops":
		handle_ops(app, stored.id, client, request, response)

	case request.method == "GET" && segments[2] == "events":
		handle_events(app, stored.id, client, request, response)

	case:
		respond_error(response, "not_found", 404)
	}
}

member_session :: proc(app: ^App, request: ^Request, chamber_id: string) -> (client: core.Client, ok: bool) {
	wanted := strings.concatenate({web.SESSION_COOKIE_PREFIX, chamber_id}, context.temp_allocator)

	for pair in strings.split(request.headers["cookie"], ";", context.temp_allocator) {
		name, _, value := strings.partition(strings.trim_space(pair), "=")

		if name == wanted {
			return web.verify_session(app.secret, chamber_id, value, time.now(), context.temp_allocator)
		}
	}

	return {}, false
}

handle_ops :: proc(app: ^App, chamber_id: string, client: core.Client, request: ^Request, response: ^Response) {
	body, body_err := read_body(request, app.chambers.quotas.op_payload_bytes)
	switch body_err {
	case .none:

	case .too_large:
		respond_error(response, "payload_too_large", 413)
		return

	case .incomplete:
		response.status, response.close = 400, true
		return
	}

	fields, is_object := web.parse_json_object(string(body))
	if !is_object {
		respond_error(response, "invalid_payload", 400)
		return
	}

	op, failure := web.parse_op(fields)
	age, age_ok := web.parse_op_age(fields)
	if !age_ok {
		failure = .invalid_payload
	}

	if failure != .none {
		code, _ := reflect.enum_name_from_value(failure)
		respond_error(response, code, 400 if failure == .invalid_payload else 422)
		return
	}

	chamber, loaded := core.hold_chamber(app.chambers, chamber_id)
	if !loaded {
		response.status, response.close = 500, true
		return
	}

	seq, rejection := core.submit_op(app.chambers, chamber, client, op, age)
	core.release_chamber(app.chambers, chamber)

	#partial switch rejection {
	case .none:
		respond_json(response, web.Op_Reply{seq}, 200)

	case .invalid_payload:
		respond_error(response, "invalid_payload", 400)

	case .duplicate_id, .stale_op:
		code, _ := reflect.enum_name_from_value(rejection)
		respond_error(response, code, 409)

	case .storage_failed:
		response.status, response.close = 500, true

	case:
		code, _ := reflect.enum_name_from_value(rejection)
		respond_error(response, code, 422)
	}
}

handle_events :: proc(app: ^App, chamber_id: string, client: core.Client, request: ^Request, response: ^Response) {
	stream := stream_create(request.connection.socket)
	defer stream_destroy(stream)

	chamber, loaded := core.hold_chamber(app.chambers, chamber_id)
	if !loaded {
		response.status, response.close = 500, true
		return
	}

	snapshot, subscriber, rejection := core.subscribe(app.chambers, chamber, client, core.Event_Sink{stream, deliver_chamber_event}, context.temp_allocator)
	if rejection != .none {
		core.release_chamber(app.chambers, chamber)
		respond_error(response, "subscriber_limit", 429)
		response.close = true
		return
	}

	body := web.Snapshot_Body{snapshot.client_id, snapshot.meta, snapshot.seq, snapshot.objects, snapshot.peers}
	append(&stream.queued, SSE_HEADING)
	append(&stream.queued, ..web.sse_render_frame(&stream.scratch, "snapshot", nil, body))
	sync.atomic_add(&stats.queued, len(stream.queued))

	core.release_chamber(app.chambers, chamber)

	response.taken_over = true
	sync.atomic_add(&stats.subscribers, 1)

	end := stream_pump(app, stream)

	core.unsubscribe(app.chambers, subscriber)
	sync.atomic_sub(&stats.subscribers, 1)

	switch end {
	case .disconnected:

	case .overflowed:
		sync.atomic_add(&stats.dropped_overflow, 1)
		discard_unsent_on_close(stream.socket)

	case .stalled:
		sync.atomic_add(&stats.dropped_timeout, 1)
		discard_unsent_on_close(stream.socket)
	}
}

stream_create :: proc(socket: net.TCP_Socket) -> ^Stream {
	stream := new(Stream)
	stream.queued = make([dynamic]byte)
	stream.scratch = strings.builder_make()
	stream.socket = socket
	stream.wake, _ = linux.eventfd(0, {.NONBLOCK, .CLOEXEC})

	return stream
}

// Runs after unsubscribe, so the core no longer delivers to the stream.
stream_destroy :: proc(stream: ^Stream) {
	sync.atomic_sub(&stats.queued, len(stream.queued))

	linux.close(stream.wake)
	delete(stream.queued)
	strings.builder_destroy(&stream.scratch)
	free(stream)
}

// Called by the core with the chamber held: it only queues and wakes, and never waits on the
// subscriber. A subscriber over the bound is doomed; shutting its socket down ends a send its
// thread may be blocked in, so the drop does not wait for the write timeout.
deliver_chamber_event :: proc(user_data: rawptr, event: core.Chamber_Event) {
	stream := (^Stream)(user_data)
	frame: []byte

	switch typed in event {
	case core.Op_Applied:
		effects := web.effects_wire(typed.effects, runtime.heap_allocator())
		defer delete(effects, runtime.heap_allocator())

		body := web.Op_Event_Body{typed.seq, typed.client_id, web.op_wire(typed.op), effects}
		frame = web.sse_render_frame(&stream.scratch, "op", typed.seq, body)

	case core.Presence_Update:
		frame = web.sse_render_frame(&stream.scratch, "presence", nil, typed)
	}

	stream_queue(stream, frame)
}

stream_queue :: proc(stream: ^Stream, frame: []byte) {
	sync.lock(&stream.mutex)
	defer sync.unlock(&stream.mutex)

	if stream.doomed {
		return
	}

	if len(stream.queued) + len(frame) > SSE_MAX_QUEUED_BYTES {
		stream.doomed = true
		linux.shutdown(linux.Fd(stream.socket), .RDWR)
	} else {
		append(&stream.queued, ..frame)
		sync.atomic_add(&stats.queued, len(frame))
	}

	one: u64 = 1
	linux.write(stream.wake, mem.ptr_to_bytes(&one))
}

stream_pump :: proc(app: ^App, stream: ^Stream) -> Stream_End {
	in_flight := make([dynamic]byte)
	defer delete(in_flight)

	for {
		sync.lock(&stream.mutex)
		doomed := stream.doomed
		stream.queued, in_flight = in_flight, stream.queued
		sync.unlock(&stream.mutex)

		if doomed {
			sync.atomic_sub(&stats.queued, len(in_flight))
			return .overflowed
		}

		if len(in_flight) > 0 {
			if end, ended := stream_send(app, stream, in_flight[:]); ended {
				return end
			}

			clear(&in_flight)
			continue
		}

		if stream_wait(app, stream) == .disconnected {
			return .disconnected
		}
	}
}

// Waits until the socket takes more, then sends what fits, so the write timeout only expires on
// a subscriber that accepted nothing for that long, however large the frame.
stream_send :: proc(app: ^App, stream: ^Stream, bytes: []byte) -> (end: Stream_End, ended: bool) {
	socket := linux.Fd(stream.socket)
	timeout := i32(time.duration_milliseconds(app.write_timeout))

	for sent := 0; sent < len(bytes); {
		writable := [1]linux.Poll_Fd{{fd = socket, events = {.OUT}}}
		ready, poll_errno := linux.poll(writable[:], timeout)
		if poll_errno == .EINTR {
			continue
		}

		block := bytes[sent:][:min(SSE_SEND_BLOCK_BYTES, len(bytes) - sent)]
		count, send_errno := linux.send(socket, block, {.NOSIGNAL, .DONTWAIT})
		if ready > 0 && send_errno == .NONE {
			sent += count
			sync.atomic_sub(&stats.queued, count)
			continue
		}

		if ready > 0 && send_errno == .EAGAIN {
			continue
		}

		sync.atomic_sub(&stats.queued, len(bytes) - sent)

		sync.lock(&stream.mutex)
		doomed := stream.doomed
		sync.unlock(&stream.mutex)

		switch {
		case doomed:
			return .overflowed, true

		case ready == 0:
			return .stalled, true
		}

		return .disconnected, true
	}

	return {}, false
}

Stream_Wait :: enum {
	woken,
	disconnected,
}

// Waits for a frame, a quiet keepalive interval, or the peer hanging up, whichever is first.
stream_wait :: proc(app: ^App, stream: ^Stream) -> Stream_Wait {
	waited := [2]linux.Poll_Fd{{fd = linux.Fd(stream.socket), events = {.IN, .RDHUP}}, {fd = stream.wake, events = {.IN}}}

	ready, errno := linux.poll(waited[:], i32(time.duration_milliseconds(app.keepalive)))
	if errno == .EINTR {
		return .woken
	}

	if ready == 0 {
		stream_queue(stream, transmute([]byte)string(SSE_KEEPALIVE_FRAME))
		return .woken
	}

	if waited[0].revents != {} {
		ignored: [64]byte
		count, err := net.recv_tcp(stream.socket, ignored[:])

		if err != nil || count == 0 {
			return .disconnected
		}
	}

	if waited[1].revents != {} {
		counter: u64
		linux.read(stream.wake, mem.ptr_to_bytes(&counter))
	}

	return .woken
}

// A stalled subscriber resyncs from a fresh snapshot, so the frames still queued in the kernel
// are worthless: closing with a reset discards them instead of trickling them out first.
discard_unsent_on_close :: proc(socket: net.TCP_Socket) {
	discard_unsent := posix.linger{l_onoff = 1, l_linger = 0}
	posix.setsockopt(posix.FD(socket), posix.SOL_SOCKET, .LINGER, &discard_unsent, size_of(discard_unsent))
}

respond_stats :: proc(response: ^Response) {
	subscribers := sync.atomic_load(&stats.subscribers)
	queued := sync.atomic_load(&stats.queued)
	dropped_overflow := sync.atomic_load(&stats.dropped_overflow)
	dropped_timeout := sync.atomic_load(&stats.dropped_timeout)
	chambers_loaded := sync.atomic_load(&stats.chambers_loaded)

	response.content_type = "text/plain"
	fmt.sbprintf(&response.body, "subscribers=%d queued=%d dropped_overflow=%d dropped_timeout=%d chambers_loaded=%d", subscribers, queued, dropped_overflow, dropped_timeout, chambers_loaded)
}

respond_json :: proc(response: ^Response, body: any, status: int) {
	response.status = status
	response.content_type = "application/json"

	options := json.Marshal_Options{use_enum_names = true}
	json.marshal_to_builder(&response.body, body, &options)
}

respond_error :: proc(response: ^Response, code: string, status: int) {
	respond_json(response, web.Error_Body{code}, status)
}

number_argument :: proc(index: int, fallback: f64) -> f64 {
	if index >= len(os.args) {
		return fallback
	}

	return strconv.parse_f64(os.args[index]) or_else fallback
}

seconds :: proc(value: f64) -> time.Duration {
	return time.Duration(value * f64(time.Second))
}
