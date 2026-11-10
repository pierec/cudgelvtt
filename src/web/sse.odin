package web

import "base:runtime"
import "core:encoding/json"
import "core:mem"
import "core:net"
import "core:strings"
import "core:sync"
import "core:sys/linux"
import "core:sys/posix"
import "core:time"

import "../core"
import "../httpd"
import _ "../json_number"

SSE_MAX_QUEUED_BYTES :: 1 << 20
SSE_KEEPALIVE_FRAME :: ":ka\n\n"

// The core fills `queued` through the sink while it holds the chamber; the subscriber's own
// thread drains it to the socket. `wake` ends that thread's wait when there is something to send.
Sse_Stream :: struct {
	mutex:   sync.Mutex,
	queued:  [dynamic]byte,
	doomed:  bool,
	socket:  net.TCP_Socket,
	wake:    linux.Fd,
	scratch: strings.Builder,
}

@(private = "file")
Stream_End :: enum {
	disconnected,
	overflowed,
	stalled,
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

handle_events :: proc(state: ^Web_State, stored: core.Stored_Chamber, client: core.Client, request: ^httpd.Request, response: ^httpd.Response) {
	httpd.set_header(response, "content-type", "text/event-stream")
	if request.is_head {
		return
	}

	stream := sse_stream_create(request.connection.socket)
	defer sse_stream_destroy(stream)

	chamber, loaded := core.hold_chamber(state.chambers, stored.id)
	if !loaded {
		respond_failure(response)
		return
	}

	snapshot, subscriber, rejection := core.subscribe(state.chambers, chamber, client, core.Event_Sink{stream, deliver_chamber_event}, context.temp_allocator)
	if rejection != .none {
		core.release_chamber(state.chambers, chamber)
		clear(&response.headers)
		respond_error(response, "subscriber_limit", .Too_Many_Requests)
		response.close = true
		return
	}

	body := Snapshot_Body{snapshot.client_id, snapshot.meta, snapshot.seq, snapshot.objects, snapshot.peers}
	append(&stream.queued, ..sse_render_frame(&stream.scratch, "snapshot", nil, body))

	core.release_chamber(state.chambers, chamber)
	defer core.unsubscribe(state.chambers, subscriber)

	httpd.set_header(response, "cache-control", "no-cache")
	if !httpd.begin_stream(request, response) {
		return
	}

	if sse_stream_pump(state, stream) != .disconnected {
		discard_unsent_on_close(stream.socket)
	}
}

@(private = "file")
sse_stream_create :: proc(socket: net.TCP_Socket) -> ^Sse_Stream {
	allocator := runtime.heap_allocator()

	stream := new(Sse_Stream, allocator)
	stream.queued = make([dynamic]byte, allocator)
	stream.scratch = strings.builder_make(allocator)
	stream.socket = socket
	stream.wake, _ = linux.eventfd(0, {.NONBLOCK, .CLOEXEC})

	return stream
}

// Runs after unsubscribe, so the core no longer delivers to the stream.
@(private = "file")
sse_stream_destroy :: proc(stream: ^Sse_Stream) {
	linux.close(stream.wake)
	delete(stream.queued)
	strings.builder_destroy(&stream.scratch)
	free(stream, runtime.heap_allocator())
}

// The frame lives in scratch until the next render, so callers copy it out at once.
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

// Called by the core with the chamber held: it only queues and wakes, and never waits on the
// subscriber.
@(private = "file")
deliver_chamber_event :: proc(user_data: rawptr, event: core.Chamber_Event) {
	stream := (^Sse_Stream)(user_data)

	switch typed in event {
	case core.Op_Applied:
		effects := effects_wire(typed.effects, runtime.heap_allocator())
		defer delete(effects, runtime.heap_allocator())

		body := Op_Event_Body{typed.seq, typed.client_id, op_wire(typed.op), effects}
		sse_stream_queue(stream, sse_render_frame(&stream.scratch, "op", typed.seq, body))

	case core.Presence_Update:
		sse_stream_queue(stream, sse_render_frame(&stream.scratch, "presence", nil, typed))
	}
}

// A subscriber over the bound is doomed; shutting its socket down ends a send its thread may be
// blocked in, so the drop does not wait for the write timeout.
@(private = "file")
sse_stream_queue :: proc(stream: ^Sse_Stream, frame: []byte) {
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
	}

	one: u64 = 1
	linux.write(stream.wake, mem.ptr_to_bytes(&one))
}

@(private = "file")
sse_stream_pump :: proc(state: ^Web_State, stream: ^Sse_Stream) -> Stream_End {
	in_flight := make([dynamic]byte, runtime.heap_allocator())
	defer delete(in_flight)

	write_timeout := seconds_duration(state.config.sse_write_timeout_seconds)
	keepalive := seconds_duration(state.config.keepalive_seconds)

	for {
		clear(&in_flight)

		sync.lock(&stream.mutex)
		doomed := stream.doomed
		stream.queued, in_flight = in_flight, stream.queued
		sync.unlock(&stream.mutex)

		if doomed {
			return .overflowed
		}

		if len(in_flight) == 0 {
			if !sse_stream_wait(stream, keepalive) {
				return .disconnected
			}

			continue
		}

		sent := httpd.send_within(stream.socket, in_flight[:], write_timeout)
		if sent == .sent {
			continue
		}

		sync.lock(&stream.mutex)
		doomed = stream.doomed
		sync.unlock(&stream.mutex)

		switch {
		case doomed:
			return .overflowed

		case sent == .stalled:
			return .stalled
		}

		return .disconnected
	}
}

// Waits for a frame, a quiet keepalive interval, or the peer hanging up, whichever is first.
@(private = "file")
sse_stream_wait :: proc(stream: ^Sse_Stream, keepalive: time.Duration) -> (connected: bool) {
	waited := [2]linux.Poll_Fd{{fd = linux.Fd(stream.socket), events = {.IN, .RDHUP}}, {fd = stream.wake, events = {.IN}}}

	ready, errno := linux.poll(waited[:], i32(time.duration_milliseconds(keepalive)))
	if errno == .EINTR {
		return true
	}

	if ready == 0 {
		sse_stream_queue(stream, transmute([]byte)string(SSE_KEEPALIVE_FRAME))
		return true
	}

	if waited[0].revents != {} {
		ignored: [64]byte
		count, err := net.recv_tcp(stream.socket, ignored[:])

		if err != nil || count == 0 {
			return false
		}
	}

	if waited[1].revents != {} {
		counter: u64
		linux.read(stream.wake, mem.ptr_to_bytes(&counter))
	}

	return true
}

// A stalled peer resyncs or retries from scratch, so the bytes still queued in the kernel are
// worthless: closing with a reset discards them instead of trickling them out first.
discard_unsent_on_close :: proc(socket: net.TCP_Socket) {
	discard_unsent := posix.linger{l_onoff = 1, l_linger = 0}
	posix.setsockopt(posix.FD(socket), posix.SOL_SOCKET, .LINGER, &discard_unsent, size_of(discard_unsent))
}

@(private = "file")
seconds_duration :: proc(seconds: f64) -> time.Duration {
	return time.Duration(seconds * f64(time.Second))
}
