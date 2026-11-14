package web

import "core:strings"
import "core:time"

import "../core"
import "../httpd"

IMAGE_CHUNK_BYTES :: 64 * 1024
IMAGE_STALL_TIMEOUT :: 15 * time.Second
IMAGE_ROUTE :: "/img/"

Uploaded_Body :: struct {
	file:      string,
	natural_w: int,
	natural_h: int,
}

handle_image_upload :: proc(state: ^Web_State, chamber: core.Stored_Chamber, _: core.Client, request: ^httpd.Request, response: ^httpd.Response) {
	body, err := httpd.read_body(request, state.chambers.quotas.image_bytes)

	switch err {
	case .none:

	case .too_large:
		respond_error(response, "image_too_large", .Payload_Too_Large)
		return

	case .incomplete, .malformed:
		respond_error(response, "invalid_payload", .Bad_Request)
		return
	}

	uploaded, rejection := core.store_image(state.chambers, chamber.id, body, context.temp_allocator)

	switch rejection {
	case .none:
		respond_json(response, Uploaded_Body{uploaded.file, uploaded.natural_w, uploaded.natural_h}, .Created)

	case .too_large:
		respond_error(response, "image_too_large", .Payload_Too_Large)

	case .unsupported_image:
		respond_error(response, "unsupported_image", .Unsupported_Media_Type)

	case .quota_exceeded:
		respond_error(response, "image_quota_exceeded", .Unprocessable_Content)

	case .storage_failed:
		respond_failure(response)
	}
}

handle_image_fetch :: proc(state: ^Web_State, chamber: core.Stored_Chamber, _: core.Client, request: ^httpd.Request, response: ^httpd.Response) {
	file := request.path[strings.index(request.path, IMAGE_ROUTE) + len(IMAGE_ROUTE):]
	source, outcome := core.load_image(state.chambers, chamber.id, file)

	switch outcome {
	case .found:
		send_image(state, source, request, response)
		core.release_image(state.chambers, source)

	case .missing:
		respond_error(response, "not_found", .Not_Found)

	case .failed:
		respond_failure(response)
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

// Sends one chunk at a time, so an image never sits in memory whole and a reader that stops
// reading holds only its own thread and one chunk.
@(private = "file")
send_image :: proc(state: ^Web_State, source: core.Image_Source, request: ^httpd.Request, response: ^httpd.Response) {
	httpd.set_header(response, "content-type", image_content_type(source.format))
	httpd.set_header(response, "x-content-type-options", "nosniff")

	if !httpd.begin_stream(request, response, source.size) || request.is_head {
		return
	}

	socket := request.connection.socket
	chunk := make([]byte, IMAGE_CHUNK_BYTES, context.temp_allocator)

	for remaining := source.size; remaining > 0; {
		count, read := core.read_image_chunk(state.chambers, source, chunk[:min(len(chunk), remaining)])
		if !read || count == 0 {
			response.close = true
			return
		}

		switch httpd.send_within(socket, chunk[:count], IMAGE_STALL_TIMEOUT) {
		case .sent:
			remaining -= count

		case .stalled:
			discard_unsent_on_close(socket)
			response.close = true
			return

		case .closed:
			response.close = true
			return
		}
	}
}
