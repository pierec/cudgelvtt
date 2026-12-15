package web

import "base:runtime"
import "core:encoding/json"
import "core:mem"
import "core:mem/virtual"
import "core:net"
import "core:strings"
import "core:sync"
import "core:sys/linux"
import "core:time"

import "../core"
import "../httpd"
import _ "../json_number"
import _ "../json_text"

// The most a subscriber's backlog may hold when an event arrives ([SYNC-9]), and the most the frame
// of an op other than a revert may hold ([SYNC-9c]). A larger frame is a large frame ([SYNC-9e]).
SSE_MAX_QUEUED_BYTES :: 1 << 20
SSE_WRITE_PIECE_BYTES :: 64 << 10
SSE_KEEPALIVE_FRAME :: ":ka\n\n"

// An event rendered once per broadcast and shared by the queue of every subscriber it reaches
// ([ARCH-14]); its bytes never change. Each holder owns one reference, and whichever thread
// releases the last one frees the frame.
Sse_Frame :: struct {
	references: int,
	bytes:      []byte,
	allocator:  runtime.Allocator,
}

// The core fills `queued` through the sink while it holds the chamber; the subscriber's own
// thread drains it to the socket. `backlog` counts the bytes of the frames accepted and not yet
// written to the socket, those the thread is writing included, except a large frame's:
// `receiving_large` holds from when one is accepted until its last byte is written ([SYNC-9e]).
// `wake` ends that thread's wait when there is something to send.
Sse_Stream :: struct {
	mutex:           sync.Mutex,
	queued:          [dynamic]^Sse_Frame,
	backlog:         int,
	receiving_large: bool,
	doomed:          bool,
	socket:          net.TCP_Socket,
	wake:            linux.Fd,
}

@(private = "file")
Stream_End :: enum {
	disconnected,
	overflowed,
	stalled,
}

Snapshot_Body :: struct {
	client_id: string,
	meta:      Chamber_Meta_Wire,
	seq:       i64,
	objects:   []Object_Wire,
	peers:     []Peer_Wire,
}

Presence_Wire :: struct {
	status:    core.Presence_Status,
	client_id: string,
	name:      string,
	count:     int,
}

presence_wire :: proc(update: core.Presence_Update) -> Presence_Wire {
	return Presence_Wire{update.status, update.client_id, update.name, update.count}
}

Op_Event_Body :: struct {
	seq:       i64,
	client_id: string,
	op:        Op_Wire,
	effects:   []Effect_Wire,
	deleted:   []string,
}

handle_events :: proc(state: ^Web_State, chamber_id: string, client: core.Client, request: ^httpd.Request, response: ^httpd.Response) {
	httpd.set_header(response, "content-type", "text/event-stream")
	if request.is_head {
		return
	}

	stream := sse_stream_create(request.connection.socket)
	defer sse_stream_destroy(stream)

	snapshot_memory: virtual.Arena
	if virtual.arena_init_growing(&snapshot_memory) != nil {
		respond_failure(response)
		return
	}

	sink := core.Event_Sink{user_data = stream, deliver = deliver_chamber_event}
	snapshot, subscriber, rejection := core.subscribe(state.chambers, chamber_id, client, sink, virtual.arena_allocator(&snapshot_memory))

	if rejection == .storage_failed {
		virtual.arena_destroy(&snapshot_memory)
		respond_failure(response)
		return
	}

	if rejection != .none {
		virtual.arena_destroy(&snapshot_memory)
		clear(&response.headers)
		respond_error(response, "subscriber_limit", .Too_Many_Requests)
		response.close = true
		return
	}
	count_subscribers(1)
	defer {
		core.unsubscribe(state.chambers, subscriber)
		count_subscribers(-1)
	}

	if snapshot.name != client.name {
		issue_session_cookie(state.config, response, core.Client{client.chamber_id, client.client_id, snapshot.name}, time.now())
	}

	httpd.set_header(response, "cache-control", "no-cache")
	end, ended := sse_stream_open(state, stream, snapshot, &snapshot_memory, request, response)
	if !ended {
		end = sse_stream_pump(state, stream)
	}

	if end != .disconnected {
		httpd.discard_unsent_on_close(stream.socket)
	}
}

// The head goes out before the snapshot is rendered, and the chamber is not held meanwhile: a
// large snapshot delays neither its own response head nor the chamber's other members. Events
// applied in the meantime wait in the stream's queue, behind the snapshot.
@(private = "file")
sse_stream_open :: proc(state: ^Web_State, stream: ^Sse_Stream, snapshot: core.Snapshot, snapshot_memory: ^virtual.Arena, request: ^httpd.Request, response: ^httpd.Response) -> (end: Stream_End, ended: bool) {
	if !httpd.begin_stream(request, response) {
		virtual.arena_destroy(snapshot_memory)
		return .disconnected, true
	}

	frame := strings.builder_make(runtime.heap_allocator())
	defer strings.builder_destroy(&frame)

	snapshot_allocator := virtual.arena_allocator(snapshot_memory)
	body := Snapshot_Body{snapshot.client_id, meta_wire(snapshot.meta), snapshot.seq, objects_wire(snapshot.objects, snapshot_allocator), peers_wire(snapshot.peers, snapshot_allocator)}
	sse_render_frame(&frame, "snapshot", nil, body)
	virtual.arena_destroy(snapshot_memory)

	return sse_stream_send(state, stream, frame.buf[:])
}

@(private)
sse_stream_create :: proc(socket: net.TCP_Socket) -> ^Sse_Stream {
	allocator := runtime.heap_allocator()

	stream := new(Sse_Stream, allocator)
	stream.queued = make([dynamic]^Sse_Frame, allocator)
	stream.socket = socket
	stream.wake, _ = linux.eventfd(0, {.NONBLOCK, .CLOEXEC})

	return stream
}

// Runs after unsubscribe, so the core no longer delivers to the stream.
@(private)
sse_stream_destroy :: proc(stream: ^Sse_Stream) {
	linux.close(stream.wake)
	release_frames(stream.queued[:])
	delete(stream.queued)
	free(stream, runtime.heap_allocator())
}

// Renders an event's frame, holding the caller's one reference.
@(private)
sse_event_frame :: proc(name: string, id: Maybe(i64), body: any, allocator: runtime.Allocator) -> ^Sse_Frame {
	rendered := strings.builder_make(allocator)
	sse_render_frame(&rendered, name, id, body)

	return sse_frame_owning(rendered.buf[:], allocator)
}

@(private)
sse_keepalive_frame :: proc(allocator: runtime.Allocator) -> ^Sse_Frame {
	bytes := make([]byte, len(SSE_KEEPALIVE_FRAME), allocator)
	copy(bytes, SSE_KEEPALIVE_FRAME)

	return sse_frame_owning(bytes, allocator)
}

// Takes `bytes`, which `allocator` made, as a frame holding the caller's one reference.
@(private)
sse_frame_owning :: proc(bytes: []byte, allocator: runtime.Allocator) -> ^Sse_Frame {
	frame := new(Sse_Frame, allocator)
	frame^ = Sse_Frame{references = 1, bytes = bytes, allocator = allocator}

	return frame
}

@(private)
sse_frame_retain :: proc(frame: ^Sse_Frame) {
	sync.atomic_add(&frame.references, 1)
}

@(private)
sse_frame_release :: proc(frame: ^Sse_Frame) {
	if sync.atomic_sub(&frame.references, 1) == 1 {
		delete(frame.bytes, frame.allocator)
		free(frame, frame.allocator)
	}
}

@(private = "file")
release_frames :: proc(frames: []^Sse_Frame) {
	for frame in frames {
		sse_frame_release(frame)
	}
}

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

// The renderer main installs on the core: each event becomes one frame that every subscriber's
// queue shares ([ARCH-14]), and the core refuses an op other than a revert whose frame is over the
// stream bound ([SYNC-9c]).
sse_event_renderer :: proc() -> core.Event_Renderer {
	return core.Event_Renderer{render = render_chamber_event, release = release_chamber_event, max_op_event_bytes = SSE_MAX_QUEUED_BYTES}
}

// Called by the core once per event with the chamber held, on the thread that acted. The core
// holds the frame's first reference and releases it after the last delivery.
@(private = "file")
render_chamber_event :: proc(event: core.Chamber_Event) -> (rendered: rawptr, bytes: int) {
	frame := sse_chamber_event_frame(event)

	return frame, len(frame.bytes)
}

@(private = "file")
sse_chamber_event_frame :: proc(event: core.Chamber_Event) -> ^Sse_Frame {
	allocator := runtime.heap_allocator()

	switch typed in event {
	case core.Op_Applied:
		effects := effects_wire(typed.effects, allocator)
		defer delete_effects_wire(effects, allocator)

		deleted := make([]string, len(typed.op.deleted), allocator)
		defer delete(deleted, allocator)
		copy(deleted, typed.op.deleted)

		op := op_wire(typed.op, allocator)
		defer delete_op_wire(op, allocator)

		body := Op_Event_Body{typed.seq, typed.client_id, op, effects, deleted}
		return sse_event_frame("op", typed.seq, body, allocator)

	case core.Presence_Update:
		return sse_event_frame("presence", nil, presence_wire(typed), allocator)

	case core.Beckon_Sent:
		return sse_event_frame("beckon", nil, beckon_event_body(typed), allocator)
	}

	return nil
}

@(private = "file")
release_chamber_event :: proc(rendered: rawptr) {
	sse_frame_release((^Sse_Frame)(rendered))
}

// Called by the core with the chamber held: it only queues and wakes, and never waits on the
// subscriber.
@(private = "file")
deliver_chamber_event :: proc(user_data: rawptr, _: core.Chamber_Event, rendered: rawptr) {
	sse_stream_queue((^Sse_Stream)(user_data), (^Sse_Frame)(rendered))
}

// A subscriber whose backlog is over the bound when a frame arrives is doomed ([SYNC-9]), and so is
// one still receiving a large frame when another arrives ([SYNC-9f]); otherwise it takes its own
// reference to the frame. A large frame stays out of the backlog, so it never dooms a subscriber
// that keeps reading ([SYNC-9e]). Shutting a doomed subscriber's socket down ends a send its thread
// may be blocked in, so the drop does not wait for the write timeout.
@(private)
sse_stream_queue :: proc(stream: ^Sse_Stream, frame: ^Sse_Frame) {
	sync.lock(&stream.mutex)
	defer sync.unlock(&stream.mutex)

	if stream.doomed {
		return
	}

	large := is_large_frame(frame)

	if stream.backlog > SSE_MAX_QUEUED_BYTES || (large && stream.receiving_large) {
		stream.doomed = true
		linux.shutdown(linux.Fd(stream.socket), .RDWR)
	} else {
		sse_frame_retain(frame)
		append(&stream.queued, frame)

		if large {
			stream.receiving_large = true
		} else {
			stream.backlog += len(frame.bytes)
		}
	}

	one: u64 = 1
	linux.write(stream.wake, mem.ptr_to_bytes(&one))
}

@(private)
is_large_frame :: proc(frame: ^Sse_Frame) -> bool {
	return len(frame.bytes) > SSE_MAX_QUEUED_BYTES
}

// Hands the queued frames to the subscriber's thread in `batch`, which must be empty. They stay
// in the backlog until they are written.
@(private)
sse_stream_take :: proc(stream: ^Sse_Stream, batch: ^[dynamic]^Sse_Frame) -> (doomed: bool) {
	sync.lock(&stream.mutex)
	defer sync.unlock(&stream.mutex)

	if stream.doomed {
		return true
	}

	stream.queued, batch^ = batch^, stream.queued

	return false
}

@(private)
sse_stream_written :: proc(stream: ^Sse_Stream, count: int) {
	sync.lock(&stream.mutex)
	defer sync.unlock(&stream.mutex)

	stream.backlog -= count
}

// The last byte of the large frame the subscriber was receiving reached the socket.
@(private)
sse_stream_large_written :: proc(stream: ^Sse_Stream) {
	sync.lock(&stream.mutex)
	defer sync.unlock(&stream.mutex)

	stream.receiving_large = false
}

@(private = "file")
sse_stream_pump :: proc(state: ^Web_State, stream: ^Sse_Stream) -> Stream_End {
	batch := make([dynamic]^Sse_Frame, runtime.heap_allocator())
	defer delete(batch)

	keepalive := seconds_duration(state.config.keepalive_seconds)

	for {
		if sse_stream_take(stream, &batch) {
			return .overflowed
		}

		if len(batch) == 0 {
			if !sse_stream_wait(stream, keepalive) {
				return .disconnected
			}

			continue
		}

		end, ended := sse_stream_write(state, stream, batch[:])
		clear(&batch)

		if ended {
			return end
		}
	}
}

// Writes the batch in order and releases every frame in it, each as soon as it is written. A
// frame goes out in pieces, so the backlog drops as its bytes reach the socket; a large frame,
// never in the backlog, is done with its last piece.
@(private = "file")
sse_stream_write :: proc(state: ^Web_State, stream: ^Sse_Stream, batch: []^Sse_Frame) -> (end: Stream_End, ended: bool) {
	for frame, index in batch {
		end, ended = sse_stream_write_frame(state, stream, frame)
		sse_frame_release(frame)

		if ended {
			release_frames(batch[index + 1:])
			return end, true
		}
	}

	return {}, false
}

@(private = "file")
sse_stream_write_frame :: proc(state: ^Web_State, stream: ^Sse_Stream, frame: ^Sse_Frame) -> (end: Stream_End, ended: bool) {
	large := is_large_frame(frame)

	for written := 0; written < len(frame.bytes); {
		piece := frame.bytes[written:][:min(SSE_WRITE_PIECE_BYTES, len(frame.bytes) - written)]

		if end, ended = sse_stream_send(state, stream, piece); ended {
			return end, true
		}

		written += len(piece)
		if !large {
			sse_stream_written(stream, len(piece))
		}
	}

	if large {
		sse_stream_large_written(stream)
	}

	return {}, false
}

@(private = "file")
sse_stream_send :: proc(state: ^Web_State, stream: ^Sse_Stream, bytes: []byte) -> (end: Stream_End, ended: bool) {
	sent := httpd.send_within(stream.socket, bytes, seconds_duration(state.config.sse_write_timeout_seconds))
	if sent == .sent {
		return {}, false
	}

	sync.lock(&stream.mutex)
	doomed := stream.doomed
	sync.unlock(&stream.mutex)

	switch {
	case doomed:
		return .overflowed, true

	case sent == .stalled:
		return .stalled, true
	}

	return .disconnected, true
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
		frame := sse_keepalive_frame(runtime.heap_allocator())
		sse_stream_queue(stream, frame)
		sse_frame_release(frame)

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

@(private = "file")
seconds_duration :: proc(seconds: f64) -> time.Duration {
	return time.Duration(seconds * f64(time.Second))
}
