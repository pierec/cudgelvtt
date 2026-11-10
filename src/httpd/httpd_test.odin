package httpd

import "core:strings"
import "core:testing"

@(test)
a_request_line_gives_method_and_path :: proc(t: ^testing.T) {
	request, read := parse_head("POST /c/ABCDEFGH/ops?x=1 HTTP/1.1\r\nHost: example")

	testing.expect_value(t, read, Head_Read.parsed)
	testing.expect_value(t, request.method, "POST")
	testing.expect_value(t, request.path, "/c/ABCDEFGH/ops")
	testing.expect(t, request.is_http_1_1)
	testing.expect(t, !request.is_head)
}

@(test)
header_names_are_matched_in_lowercase :: proc(t: ^testing.T) {
	request, read := parse_head("GET / HTTP/1.1\r\nContent-LENGTH:  12 \r\nX-Note: a: b")

	testing.expect_value(t, read, Head_Read.parsed)
	testing.expect_value(t, request.content_length, 12)
	testing.expect_value(t, request.headers["x-note"], "a: b")
}

@(test)
a_head_request_is_marked :: proc(t: ^testing.T) {
	request, _ := parse_head("HEAD / HTTP/1.0")

	testing.expect(t, request.is_head)
	testing.expect(t, !request.is_http_1_1)
}

@(test)
malformed_heads_are_refused :: proc(t: ^testing.T) {
	heads := []string {
		"GET /",
		"GET / HTTP/2",
		"GET  / HTTP/1.1",
		"GET / HTTP/1.1\r\nno-colon",
		"GET / HTTP/1.1\r\n folded: x",
		"GET / HTTP/1.1\r\n: empty-name",
		"GET / HTTP/1.1\r\nContent-Length: -1",
		"GET / HTTP/1.1\r\nContent-Length: 18446744073709551615",
		"GET / HTTP/1.1\r\nContent-Length: 1e3",
		"GET / HTTP/1.1\r\nContent-Length: ",
		"GET / HTTP/1.1\r\nContent-Length: 1\r\nContent-Length: 2",
	}

	for head in heads {
		_, read := parse_head(head)
		testing.expectf(t, read == .malformed, "%q read as %v", head, read)
	}
}

@(test)
a_transfer_encoding_is_not_supported :: proc(t: ^testing.T) {
	_, read := parse_head("POST / HTTP/1.1\r\nTransfer-Encoding: chunked")

	testing.expect_value(t, read, Head_Read.unsupported_encoding)
}

@(test)
a_cookie_is_found_by_name :: proc(t: ^testing.T) {
	request, _ := parse_head("GET / HTTP/1.1\r\nCookie: a=1; vtt_ABCDEFGH=x.y=z; b=2")

	value, found := request_cookie(&request, "vtt_ABCDEFGH")
	_, other_found := request_cookie(&request, "vtt_")

	testing.expect(t, found)
	testing.expect_value(t, value, "x.y=z")
	testing.expect(t, !other_found)
}

@(test)
a_response_head_carries_status_headers_and_length :: proc(t: ^testing.T) {
	response := Response{status = .Payload_Too_Large, close = true}
	response.headers = make([dynamic]Header, context.temp_allocator)
	set_header(&response, "content-type", "application/json")

	head := string(response_head(response, 27))

	testing.expect(t, strings.has_prefix(head, "HTTP/1.1 413 Payload Too Large\r\n"))
	testing.expect(t, strings.contains(head, "content-type: application/json\r\n"))
	testing.expect(t, strings.contains(head, "connection: close\r\n"))
	testing.expect(t, strings.has_suffix(head, "content-length: 27\r\n\r\n"))
}

@(test)
a_stream_of_unknown_length_has_no_content_length :: proc(t: ^testing.T) {
	head := string(response_head(Response{status = .OK, close = true}, nil))

	testing.expect(t, !strings.contains(head, "content-length"))
}
