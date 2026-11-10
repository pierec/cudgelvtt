package web

import "base:runtime"
import "core:bytes"
import "core:nbio"
import "core:net"
import "core:sys/posix"
import "core:time"

import http "deps:odin-http"

import "../core"

Image_Upload :: struct {
	state:      ^Web_State,
	chamber_id: string,
	response:   ^http.Response,
}

IMAGE_CHUNK_BYTES :: 64 * 1024
IMAGE_STALL_TIMEOUT :: 15 * time.Second
IMAGE_SEND_BUFFER_BYTES :: 128 * 1024
IMAGE_BUFFER_RELEASE_DELAY :: 1 * time.Second

Image_Download :: struct {
	state:       ^Web_State,
	response:    ^http.Response,
	source:      core.Image_Source,
	buffer:      []byte,
	pending:     []byte,
	head_length: int,
	remaining:   int,
	progressed:  time.Tick,
	send_op:     ^nbio.Operation,
	watchdog_op: ^nbio.Operation,
}

Uploaded_Body :: struct {
	file:      string,
	natural_w: int,
	natural_h: int,
}

handle_image_upload :: proc(state: ^Web_State, chamber: core.Stored_Chamber, _: core.Client, request: ^http.Request, response: ^http.Response) {
	upload := new_clone(Image_Upload{state, chamber.id, response}, context.temp_allocator)

	http.body(request, state.chambers.quotas.image_bytes, upload, on_image_body)
}

handle_image_fetch :: proc(state: ^Web_State, chamber: core.Stored_Chamber, _: core.Client, request: ^http.Request, response: ^http.Response) {
	source, outcome := core.load_image(state.chambers, chamber.id, request.url_params[1])

	switch outcome {
	case .found:
		if request.is_head {
			core.release_image(state.chambers, source)
			image_head_respond(response, source)
			return
		}

		image_download_start(state, response, source)

	case .missing:
		respond_error(response, "not_found", .Not_Found)

	case .failed:
		http.headers_set_close(&response.headers)
		http.respond(response, http.Status.Internal_Server_Error)
	}
}

@(private = "file")
image_content_type :: proc(format: core.Image_Format) -> string {
	switch format {
	case .png:
		return "image/png"

	case .jpeg:
		return "image/jpeg"

	case .webp:
		return "image/webp"

	case .gif:
		return "image/gif"
	}

	return ""
}

@(private = "file")
image_head_respond :: proc(response: ^http.Response, source: core.Image_Source) {
	image_write_head(response, source)
	http.respond(response)
}

@(private = "file")
image_write_head :: proc(response: ^http.Response, source: core.Image_Source) {
	response.status = .OK
	http.headers_set_content_type(&response.headers, image_content_type(source.format))
	http.headers_set_unsafe(&response.headers, "x-content-type-options", "nosniff")
	http._response_write_heading(response, source.size)
}

// Sends the response head and then one chunk at a time, so an image never sits in memory whole
// and a reader that stops reading holds only one chunk. The heap allocator is used throughout
// because the nbio callbacks have no request-scoped temp allocator to free.
@(private = "file")
image_download_start :: proc(state: ^Web_State, response: ^http.Response, source: core.Image_Source) {
	image_write_head(response, source)
	bound_send_buffer(response._conn.socket)

	head := bytes.buffer_to_bytes(&response._buf)
	allocator := runtime.heap_allocator()

	download := new(Image_Download, allocator)
	download.state = state
	download.response = response
	download.source = source
	download.remaining = source.size
	download.buffer = make([]byte, len(head) + IMAGE_CHUNK_BYTES, allocator)
	copy(download.buffer, head)
	download.head_length = len(head)

	if source.size == 0 {
		download.pending = download.buffer[:download.head_length]
		download.head_length = 0
	}

	bytes.buffer_reset(&response._buf)

	download.progressed = time.tick_now()
	image_download_watch(download, IMAGE_STALL_TIMEOUT)

	image_download_send(download)
}

// The socket reports writable only once a third of its send buffer has drained. The autotuned
// buffer grows to megabytes, so a slow but steady reader would go quiet for longer than the stall limit.
// core:net's set_option misreads integer values for this option, so the system call is made directly.
@(private = "file")
bound_send_buffer :: proc(socket: net.TCP_Socket) {
	size := i32(IMAGE_SEND_BUFFER_BYTES)
	posix.setsockopt(posix.FD(socket), posix.SOL_SOCKET, .SNDBUF, &size, size_of(size))
}

@(private = "file")
image_download_send :: proc(download: ^Image_Download) {
	if len(download.pending) == 0 {
		if download.remaining == 0 {
			image_download_finish(download, intact = true)
			return
		}

		chunk := download.buffer[download.head_length:][:IMAGE_CHUNK_BYTES]
		if len(chunk) > download.remaining {
			chunk = chunk[:download.remaining]
		}

		count, ok := core.read_image_chunk(download.state.chambers, download.source, chunk)
		if !ok {
			image_download_finish(download, intact = false)
			return
		}

		download.pending = download.buffer[:download.head_length + count]
		download.head_length = 0
		download.remaining -= count
	}

	download.send_op = nbio.send_poly(download.response._conn.socket, {download.pending}, download, on_image_sent, all = false)
}

// A send that moved any bytes completes and counts as progress, so only a socket that
// accepts nothing for IMAGE_STALL_TIMEOUT ends the download.
@(private = "file")
on_image_sent :: proc(op: ^nbio.Operation, download: ^Image_Download) {
	download.send_op = nil

	if op.send.err != nil {
		image_download_finish(download, intact = false)
		return
	}

	download.progressed = time.tick_now()
	download.pending = download.pending[op.send.sent:]
	image_download_send(download)
}

// The watchdog stands in for a send timeout, as for SSE streams: nbio panics when a linked
// timeout races the completion of its send, while removing a send is safe at any time.
@(private = "file")
image_download_watch :: proc(download: ^Image_Download, after: time.Duration) {
	download.watchdog_op = nbio.timeout_poly(after, download, on_image_watchdog)
}

@(private = "file")
on_image_watchdog :: proc(_: ^nbio.Operation, download: ^Image_Download) {
	download.watchdog_op = nil

	idle := time.tick_since(download.progressed)
	if idle >= IMAGE_STALL_TIMEOUT {
		image_download_finish(download, intact = false)
		return
	}

	image_download_watch(download, IMAGE_STALL_TIMEOUT - idle)
}

@(private = "file")
image_download_finish :: proc(download: ^Image_Download, intact: bool) {
	response := download.response

	nbio.remove(download.watchdog_op)

	if download.send_op != nil {
		nbio.remove(download.send_op)
		image_buffer_release_later(download.buffer)
	} else {
		delete(download.buffer, runtime.heap_allocator())
	}

	core.release_image(download.state.chambers, download.source)
	free(download, runtime.heap_allocator())

	if !intact {
		response._conn.state = .Will_Close
	}

	http.respond(response)
}

// Removing a send only queues its cancellation, so the kernel may still read the buffer
// until the cancel lands.
@(private = "file")
image_buffer_release_later :: proc(buffer: []byte) {
	nbio.timeout_poly(IMAGE_BUFFER_RELEASE_DELAY, buffer, proc(_: ^nbio.Operation, buffer: []byte) {
		delete(buffer, runtime.heap_allocator())
	})
}

@(private = "file")
on_image_body :: proc(user_data: rawptr, body: http.Body, err: http.Body_Error) {
	upload := (^Image_Upload)(user_data)
	response := upload.response

	if err != nil {
		if http.body_error_status(err) == .Payload_Too_Large {
			respond_error(response, "image_too_large", .Payload_Too_Large)
		} else {
			respond_error(response, "invalid_payload", .Bad_Request)
		}

		return
	}

	uploaded, rejection := core.store_image(upload.state.chambers, upload.chamber_id, transmute([]byte)body, context.temp_allocator)

	switch rejection {
	case .none:
		http.respond_json(response, Uploaded_Body{uploaded.file, uploaded.natural_w, uploaded.natural_h}, .Created)

	case .too_large:
		respond_error(response, "image_too_large", .Payload_Too_Large)

	case .unsupported_image:
		respond_error(response, "unsupported_image", .Unsupported_Media_Type)

	case .quota_exceeded:
		respond_error(response, "image_quota_exceeded", .Unprocessable_Content)

	case .storage_failed:
		http.headers_set_close(&response.headers)
		http.respond(response, http.Status.Internal_Server_Error)
	}
}
