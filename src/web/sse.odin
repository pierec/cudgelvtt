package web

import "base:runtime"
import "core:bytes"
import "core:encoding/json"
import "core:nbio"
import "core:net"
import "core:strings"
import "core:sys/posix"
import "core:time"

import http "deps:odin-http"

import "../core"
import _ "../json_number"

SSE_MAX_QUEUED_BYTES :: 1 << 20
SSE_BUFFER_RELEASE_DELAY :: 1 * time.Second
SSE_KEEPALIVE_FRAME :: ":ka\n\n"

Sse_Stream :: struct {
	state:        ^Web_State,
	subscriber:   ^core.Subscriber,
	response:     ^http.Response,
	socket:       net.TCP_Socket,
	queued:       [dynamic]byte,
	in_flight:    [dynamic]byte,
	sent:         int,
	progressed:   time.Tick,
	send_op:      ^nbio.Operation,
	recv_op:      ^nbio.Operation,
	keepalive_op: ^nbio.Operation,
	watchdog_op:  ^nbio.Operation,
	recv_buf:     [64]byte,
	doomed:       bool,
	dropped:      bool,
}

Snapshot_Body :: struct {
	client_id: string,
	meta:      core.Chamber_Meta,
	seq:       i64,
	objects:   []core.Object,
	peers:     []core.Peer,
}

Op_Event_Body :: struct {
	seq:       i64,
	client_id: string,
	op:        Op_Wire,
	effects:   []Effect_Wire,
}

handle_events :: proc(state: ^Web_State, stored: core.Stored_Chamber, client: core.Client, request: ^http.Request, response: ^http.Response) {
	if request.is_head {
		http.headers_set_content_type(&response.headers, "text/event-stream")
		http.respond(response, http.Status.OK)
		return
	}

	chamber, loaded := core.hold_chamber(state.chambers, stored.id)
	if !loaded {
		http.headers_set_close(&response.headers)
		http.respond(response, http.Status.Internal_Server_Error)
		return
	}
	defer core.release_chamber(state.chambers, chamber)

	stream := sse_stream_create(state, response)
	snapshot, subscriber, rejection := core.subscribe(state.chambers, chamber, client, core.Event_Sink{stream, deliver_chamber_event}, context.temp_allocator)

	if rejection != .none {
		sse_stream_destroy(stream)
		http.headers_set_close(&response.headers)
		respond_error(response, "subscriber_limit", .Too_Many_Requests)
		return
	}

	stream.subscriber = subscriber
	sse_stream_open(stream, snapshot)
}

@(private = "file")
sse_stream_create :: proc(state: ^Web_State, response: ^http.Response) -> ^Sse_Stream {
	allocator := runtime.heap_allocator()

	stream := new(Sse_Stream, allocator)
	stream.state = state
	stream.response = response
	stream.socket = response._conn.socket
	stream.queued = make([dynamic]byte, allocator)
	stream.in_flight = make([dynamic]byte, allocator)

	return stream
}

@(private = "file")
sse_stream_destroy :: proc(stream: ^Sse_Stream) {
	allocator := runtime.heap_allocator()

	delete(stream.queued)
	delete(stream.in_flight)
	free(stream, allocator)
}

@(private = "file")
sse_stream_open :: proc(stream: ^Sse_Stream, snapshot: core.Snapshot) {
	response := stream.response

	response.status = .OK
	http.headers_set_content_type(&response.headers, "text/event-stream")
	http.headers_set_unsafe(&response.headers, "cache-control", "no-cache")
	http.headers_set_close(&response.headers)
	http._response_write_heading(response, -1)

	append(&stream.queued, ..bytes.buffer_to_bytes(&response._buf))
	bytes.buffer_reset(&response._buf)

	body := Snapshot_Body{snapshot.client_id, snapshot.meta, snapshot.seq, snapshot.objects, snapshot.peers}
	append(&stream.queued, ..sse_render_frame(&stream.state.frame_scratch, "snapshot", nil, body))

	sse_stream_pump(stream)
	sse_stream_listen(stream)
	sse_stream_schedule_keepalive(stream)
}

// The frame lives in scratch until the next render, so callers copy it out at once. Rendering
// avoids context.temp_allocator because nbio callbacks reach here with one nothing resets.
sse_render_frame :: proc(scratch: ^strings.Builder, name: string, id: Maybe(i64), body: any) -> []byte {
	strings.builder_reset(scratch)

	if seq, has_id := id.?; has_id {
		strings.write_string(scratch, "id: ")
		strings.write_i64(scratch, seq)
		strings.write_byte(scratch, '\n')
	}

	strings.write_string(scratch, "event: ")
	strings.write_string(scratch, name)
	strings.write_string(scratch, "\ndata: ")

	options := json.Marshal_Options{use_enum_names = true}
	json.marshal_to_builder(scratch, body, &options)

	strings.write_string(scratch, "\n\n")

	return scratch.buf[:]
}

@(private = "file")
deliver_chamber_event :: proc(user_data: rawptr, event: core.Chamber_Event) {
	stream := (^Sse_Stream)(user_data)
	scratch := &stream.state.frame_scratch

	switch typed in event {
	case core.Op_Applied:
		effects := effects_wire(typed.effects, runtime.heap_allocator())
		defer delete(effects, runtime.heap_allocator())

		body := Op_Event_Body{typed.seq, typed.client_id, op_wire(typed.op), effects}
		sse_stream_queue(stream, sse_render_frame(scratch, "op", typed.seq, body))

	case core.Presence_Update:
		sse_stream_queue(stream, sse_render_frame(scratch, "presence", nil, typed))
	}
}

@(private = "file")
sse_stream_queue :: proc(stream: ^Sse_Stream, frame: []byte) {
	if stream.doomed {
		return
	}

	if len(stream.queued) + len(frame) > SSE_MAX_QUEUED_BYTES {
		sse_stream_doom(stream)
		return
	}

	append(&stream.queued, ..frame)
	sse_stream_pump(stream)
}

@(private = "file")
sse_stream_doom :: proc(stream: ^Sse_Stream) {
	stream.doomed = true

	nbio.timeout_poly(0, stream, proc(_: ^nbio.Operation, stream: ^Sse_Stream) {
		sse_stream_abort(stream)
	})
}

@(private = "file")
sse_stream_pump :: proc(stream: ^Sse_Stream) {
	if stream.send_op != nil || len(stream.queued) == 0 {
		return
	}

	stream.queued, stream.in_flight = stream.in_flight, stream.queued
	clear(&stream.queued)
	stream.sent = 0
	stream.progressed = time.tick_now()

	sse_stream_send_rest(stream)

	if stream.watchdog_op == nil {
		sse_stream_watch(stream, sse_write_timeout(stream))
	}
}

// Each send completes on partial progress, so the write timeout measures how long a subscriber
// accepts nothing, not how long a large frame such as a snapshot takes to arrive.
@(private = "file")
sse_stream_send_rest :: proc(stream: ^Sse_Stream) {
	stream.send_op = nbio.send_poly(stream.socket, {stream.in_flight[stream.sent:]}, stream, on_sse_sent, all = false)
}

// The watchdog stands in for a send timeout: nbio panics when a linked timeout races the
// completion of its send, while removing a send is safe at any time.
@(private = "file")
sse_stream_watch :: proc(stream: ^Sse_Stream, after: time.Duration) {
	stream.watchdog_op = nbio.timeout_poly(after, stream, on_sse_watchdog)
}

@(private = "file")
on_sse_watchdog :: proc(_: ^nbio.Operation, stream: ^Sse_Stream) {
	stream.watchdog_op = nil

	if stream.send_op == nil {
		return
	}

	idle := time.tick_since(stream.progressed)
	timeout := sse_write_timeout(stream)
	if idle >= timeout {
		sse_stream_abort(stream)
		return
	}

	sse_stream_watch(stream, timeout - idle)
}

@(private = "file")
sse_write_timeout :: proc(stream: ^Sse_Stream) -> time.Duration {
	return seconds_duration(stream.state.config.sse_write_timeout_seconds)
}

@(private = "file")
on_sse_sent :: proc(op: ^nbio.Operation, stream: ^Sse_Stream) {
	stream.send_op = nil

	if op.send.err != nil {
		sse_stream_abort(stream)
		return
	}

	stream.sent += op.send.sent
	stream.progressed = time.tick_now()
	if stream.sent < len(stream.in_flight) {
		sse_stream_send_rest(stream)
		return
	}

	clear(&stream.in_flight)
	sse_stream_pump(stream)
}

@(private = "file")
sse_stream_listen :: proc(stream: ^Sse_Stream) {
	stream.recv_op = nbio.recv_poly(stream.socket, {stream.recv_buf[:]}, stream, on_sse_recv)
}

@(private = "file")
on_sse_recv :: proc(op: ^nbio.Operation, stream: ^Sse_Stream) {
	stream.recv_op = nil

	if op.recv.err != nil || op.recv.received == 0 {
		sse_stream_drop(stream)
		return
	}

	sse_stream_listen(stream)
}

@(private = "file")
sse_stream_schedule_keepalive :: proc(stream: ^Sse_Stream) {
	stream.keepalive_op = nbio.timeout_poly(seconds_duration(stream.state.config.keepalive_seconds), stream, on_sse_keepalive)
}

@(private = "file")
on_sse_keepalive :: proc(_: ^nbio.Operation, stream: ^Sse_Stream) {
	stream.keepalive_op = nil

	if stream.doomed {
		return
	}

	sse_stream_queue(stream, transmute([]byte)string(SSE_KEEPALIVE_FRAME))
	sse_stream_schedule_keepalive(stream)
}

// A stalled subscriber resyncs from a fresh snapshot, so the frames still queued in the kernel
// are worthless: closing with a reset discards them instead of trickling them out first.
@(private = "file")
sse_stream_abort :: proc(stream: ^Sse_Stream) {
	if stream.dropped {
		return
	}

	discard_unsent := posix.linger{l_onoff = 1, l_linger = 0}
	posix.setsockopt(posix.FD(stream.socket), posix.SOL_SOCKET, .LINGER, &discard_unsent, size_of(discard_unsent))

	sse_stream_drop(stream)
}

@(private = "file")
sse_stream_drop :: proc(stream: ^Sse_Stream) {
	if stream.dropped {
		return
	}

	stream.dropped = true
	stream.doomed = true

	core.unsubscribe(stream.state.chambers, stream.subscriber)
	stream.subscriber = nil

	nbio.remove(stream.send_op)
	nbio.remove(stream.recv_op)
	nbio.remove(stream.keepalive_op)
	nbio.remove(stream.watchdog_op)
	stream.send_op = nil
	stream.recv_op = nil
	stream.keepalive_op = nil
	stream.watchdog_op = nil

	stream.response._conn.state = .Will_Close
	http.respond(stream.response)

	nbio.timeout_poly(SSE_BUFFER_RELEASE_DELAY, stream, proc(_: ^nbio.Operation, stream: ^Sse_Stream) {
		sse_stream_destroy(stream)
	})
}

@(private = "file")
seconds_duration :: proc(seconds: f64) -> time.Duration {
	return time.Duration(seconds * f64(time.Second))
}
