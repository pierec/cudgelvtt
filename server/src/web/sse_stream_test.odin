package web

import "base:runtime"
import "core:mem"
import "core:net"
import "core:sys/linux"
import "core:testing"

@(private = "file")
Test_Stream :: struct {
	stream: ^Sse_Stream,
	peer:   linux.Fd,
}

@(private = "file")
open_test_stream :: proc(t: ^testing.T) -> Test_Stream {
	pair: [2]linux.Fd
	testing.expect_value(t, linux.socketpair(.UNIX, .STREAM, .HOPOPT, &pair), linux.Errno.NONE)

	return Test_Stream{sse_stream_create(net.TCP_Socket(pair[0])), pair[1]}
}

@(private = "file")
close_test_stream :: proc(opened: Test_Stream) {
	socket := linux.Fd(opened.stream.socket)
	sse_stream_destroy(opened.stream)
	linux.close(socket)
	linux.close(opened.peer)
}

@(private = "file")
sized_frame :: proc(size: int, allocator: runtime.Allocator) -> ^Sse_Frame {
	return sse_frame_owning(make([]byte, size, allocator), allocator)
}

@(private = "file")
queue_and_release :: proc(stream: ^Sse_Stream, frame: ^Sse_Frame) {
	sse_stream_queue(stream, frame)
	sse_frame_release(frame)
}

// The most an op's frame may hold ([SYNC-9c]): the stream bound itself.
@(private = "file")
LARGEST_FRAME :: SSE_MAX_QUEUED_BYTES

@(test)
a_caught_up_subscriber_accepts_the_largest_frame :: proc(t: ^testing.T) {
	opened := open_test_stream(t)
	defer close_test_stream(opened)

	frame := sized_frame(LARGEST_FRAME, context.allocator)
	sse_stream_queue(opened.stream, frame)

	testing.expect_value(t, opened.stream.doomed, false)
	testing.expect_value(t, len(opened.stream.queued), 1)
	testing.expect_value(t, opened.stream.backlog, LARGEST_FRAME)
	testing.expect_value(t, frame.references, 2)

	sse_frame_release(frame)
}

@(test)
a_subscriber_over_the_bound_is_doomed_by_the_next_frame :: proc(t: ^testing.T) {
	opened := open_test_stream(t)
	defer close_test_stream(opened)

	queue_and_release(opened.stream, sized_frame(LARGEST_FRAME, context.allocator))
	queue_and_release(opened.stream, sized_frame(1, context.allocator))

	keepalive := sse_keepalive_frame(context.allocator)
	sse_stream_queue(opened.stream, keepalive)

	testing.expect_value(t, opened.stream.doomed, true)
	testing.expect_value(t, len(opened.stream.queued), 2)
	testing.expect_value(t, keepalive.references, 1)

	sse_frame_release(keepalive)
}

@(test)
a_subscriber_at_the_bound_accepts_one_more_frame :: proc(t: ^testing.T) {
	opened := open_test_stream(t)
	defer close_test_stream(opened)

	queue_and_release(opened.stream, sized_frame(SSE_MAX_QUEUED_BYTES, context.allocator))
	queue_and_release(opened.stream, sized_frame(LARGEST_FRAME, context.allocator))

	testing.expect_value(t, opened.stream.doomed, false)
	testing.expect_value(t, opened.stream.backlog, SSE_MAX_QUEUED_BYTES + LARGEST_FRAME)

	queue_and_release(opened.stream, sized_frame(10, context.allocator))

	testing.expect_value(t, opened.stream.doomed, true)
	testing.expect_value(t, len(opened.stream.queued), 2)
}

@(test)
the_frames_being_written_count_in_the_backlog :: proc(t: ^testing.T) {
	opened := open_test_stream(t)
	defer close_test_stream(opened)

	queue_and_release(opened.stream, sized_frame(LARGEST_FRAME, context.allocator))
	queue_and_release(opened.stream, sized_frame(10, context.allocator))

	batch := make([dynamic]^Sse_Frame, context.allocator)
	defer delete(batch)
	testing.expect_value(t, sse_stream_take(opened.stream, &batch), false)

	testing.expect_value(t, len(batch), 2)
	testing.expect_value(t, len(opened.stream.queued), 0)
	testing.expect_value(t, opened.stream.backlog, LARGEST_FRAME + 10)

	queue_and_release(opened.stream, sse_keepalive_frame(context.allocator))

	testing.expect_value(t, opened.stream.doomed, true)
	testing.expect_value(t, sse_stream_take(opened.stream, &batch), true)

	for frame in batch {
		sse_frame_release(frame)
	}
}

@(test)
written_bytes_leave_the_backlog :: proc(t: ^testing.T) {
	opened := open_test_stream(t)
	defer close_test_stream(opened)

	queue_and_release(opened.stream, sized_frame(LARGEST_FRAME, context.allocator))
	queue_and_release(opened.stream, sized_frame(10, context.allocator))

	batch := make([dynamic]^Sse_Frame, context.allocator)
	defer delete(batch)
	sse_stream_take(opened.stream, &batch)

	sse_stream_written(opened.stream, SSE_WRITE_PIECE_BYTES)
	queue_and_release(opened.stream, sse_keepalive_frame(context.allocator))

	testing.expect_value(t, opened.stream.doomed, false)
	testing.expect_value(t, opened.stream.backlog, LARGEST_FRAME + 10 - SSE_WRITE_PIECE_BYTES + len(SSE_KEEPALIVE_FRAME))

	for frame in batch {
		sse_frame_release(frame)
	}
}

@(private = "file")
LARGE_FRAME :: SSE_MAX_QUEUED_BYTES + 1

@(test)
a_large_frame_stays_out_of_the_backlog :: proc(t: ^testing.T) {
	opened := open_test_stream(t)
	defer close_test_stream(opened)

	queue_and_release(opened.stream, sized_frame(LARGE_FRAME, context.allocator))
	queue_and_release(opened.stream, sized_frame(LARGEST_FRAME, context.allocator))
	queue_and_release(opened.stream, sized_frame(10, context.allocator))

	testing.expect_value(t, opened.stream.doomed, false)
	testing.expect_value(t, opened.stream.receiving_large, true)
	testing.expect_value(t, opened.stream.backlog, LARGEST_FRAME + 10)

	queue_and_release(opened.stream, sse_keepalive_frame(context.allocator))

	testing.expect_value(t, opened.stream.doomed, true)
}

@(test)
a_second_large_frame_dooms_a_subscriber_still_receiving_the_first :: proc(t: ^testing.T) {
	opened := open_test_stream(t)
	defer close_test_stream(opened)

	queue_and_release(opened.stream, sized_frame(LARGE_FRAME, context.allocator))

	batch := make([dynamic]^Sse_Frame, context.allocator)
	defer delete(batch)
	sse_stream_take(opened.stream, &batch)

	queue_and_release(opened.stream, sized_frame(LARGE_FRAME, context.allocator))

	testing.expect_value(t, opened.stream.doomed, true)
	testing.expect_value(t, len(opened.stream.queued), 0)

	for frame in batch {
		sse_frame_release(frame)
	}
}

@(test)
a_large_frame_written_lets_the_next_one_in :: proc(t: ^testing.T) {
	opened := open_test_stream(t)
	defer close_test_stream(opened)

	queue_and_release(opened.stream, sized_frame(LARGE_FRAME, context.allocator))

	batch := make([dynamic]^Sse_Frame, context.allocator)
	defer delete(batch)
	sse_stream_take(opened.stream, &batch)
	sse_stream_large_written(opened.stream)

	queue_and_release(opened.stream, sized_frame(LARGE_FRAME, context.allocator))

	testing.expect_value(t, opened.stream.doomed, false)
	testing.expect_value(t, opened.stream.backlog, 0)
	testing.expect_value(t, len(opened.stream.queued), 1)

	for frame in batch {
		sse_frame_release(frame)
	}
}

@(test)
a_shared_frame_is_freed_by_its_last_release :: proc(t: ^testing.T) {
	tracking: mem.Tracking_Allocator
	mem.tracking_allocator_init(&tracking, context.allocator)
	defer mem.tracking_allocator_destroy(&tracking)
	allocator := mem.tracking_allocator(&tracking)

	first, second := open_test_stream(t), open_test_stream(t)
	frame := sized_frame(100, allocator)
	sse_stream_queue(first.stream, frame)
	sse_stream_queue(second.stream, frame)
	sse_frame_release(frame)

	close_test_stream(first)

	testing.expect_value(t, frame.references, 1)
	testing.expect_value(t, len(tracking.allocation_map), 2)

	close_test_stream(second)

	testing.expect_value(t, len(tracking.allocation_map), 0)
}
