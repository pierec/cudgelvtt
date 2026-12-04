package httpd

import "base:runtime"
import "core:net"
import "core:strings"
import "core:sys/posix"
import "core:testing"
import "core:time"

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
chunked_is_accepted_in_any_case :: proc(t: ^testing.T) {
	for coding in ([]string{"chunked", "Chunked", "CHUNKED", "chunked  "}) {
		request, read := parse_head(strings.concatenate({"POST / HTTP/1.1\r\nTransfer-Encoding: ", coding}, context.temp_allocator))

		testing.expectf(t, read == .parsed, "%q read as %v", coding, read)
		testing.expect(t, request.is_chunked)
	}
}

@(test)
other_transfer_codings_are_refused :: proc(t: ^testing.T) {
	for coding in ([]string{"gzip", "gzip, chunked", "chunked, gzip", "identity", "chunkedx"}) {
		_, read := parse_head(strings.concatenate({"POST / HTTP/1.1\r\nTransfer-Encoding: ", coding}, context.temp_allocator))

		testing.expectf(t, read == .unsupported_encoding, "%q read as %v", coding, read)
	}
}

@(test)
header_names_must_be_tokens :: proc(t: ^testing.T) {
	names := []string{"Content-Length ", "Transfer-Encoding\t", "X Note", "", "X-\x01", "X-\xc3\xa9", "X(", "X\"y", "X/y"}

	for name in names {
		_, read := parse_head(strings.concatenate({"POST / HTTP/1.1\r\n", name, ": 1"}, context.temp_allocator))
		testing.expectf(t, read == .malformed, "%q read as %v", name, read)
	}

	request, read := parse_head("GET / HTTP/1.1\r\nX-Note: a\r\nSec-Fetch-Mode: cors\r\nx_y.z~1: b")

	testing.expect_value(t, read, Head_Read.parsed)
	testing.expect_value(t, request.headers["sec-fetch-mode"], "cors")
	testing.expect_value(t, request.headers["x-note"], "a")
}

@(test)
control_bytes_in_a_header_value_are_refused :: proc(t: ^testing.T) {
	values := []string{"b\nContent-Length: 3", "b\rContent-Length: 3", "b\x00", "b\x01", "b\x1f", "b\x7f"}

	for value in values {
		_, read := parse_head(strings.concatenate({"POST / HTTP/1.1\r\nX-A: ", value}, context.temp_allocator))
		testing.expectf(t, read == .malformed, "%q read as %v", value, read)
	}
}

@(test)
tabs_and_utf8_are_allowed_in_a_header_value :: proc(t: ^testing.T) {
	request, read := parse_head("GET / HTTP/1.1\r\nX-A: a\tb\r\nCookie: n=\xc3\xa9")

	testing.expect_value(t, read, Head_Read.parsed)
	testing.expect_value(t, request.headers["x-a"], "a\tb")
	testing.expect_value(t, request.headers["cookie"], "n=\xc3\xa9")
}

@(test)
a_transfer_coding_is_compared_as_ascii :: proc(t: ^testing.T) {
	_, read := parse_head("POST / HTTP/1.1\r\nTransfer-Encoding: chun\xe2\x84\xaaed")
	testing.expect_value(t, read, Head_Read.unsupported_encoding)

	for coding in ([]string{"CHUNKED", "Chunked"}) {
		_, read = parse_head(strings.concatenate({"POST / HTTP/1.1\r\nTransfer-Encoding: ", coding}, context.temp_allocator))
		testing.expect_value(t, read, Head_Read.parsed)
	}
}

@(test)
every_token_punctuation_character_is_allowed :: proc(t: ^testing.T) {
	testing.expect(t, is_token("!#$%&'*+-.^_`|~"))
	testing.expect(t, is_token("aZ09"))
	testing.expect(t, !is_token(""))
}

@(test)
star_and_absolute_form_targets_are_accepted :: proc(t: ^testing.T) {
	for head in ([]string{"OPTIONS * HTTP/1.1", "GET http://example.com/a?b=c HTTP/1.1"}) {
		_, read := parse_head(head)
		testing.expectf(t, read == .parsed, "%q read as %v", head, read)
	}
}

@(test)
a_bare_line_break_in_the_request_line_is_refused :: proc(t: ^testing.T) {
	for head in ([]string{"GET /a\nb HTTP/1.1", "GET /a\rb HTTP/1.1", "GET / HTTP/1.1\n", "GE\nT / HTTP/1.1"}) {
		_, read := parse_head(head)
		testing.expectf(t, read == .malformed, "%q read as %v", head, read)
	}
}

@(test)
methods_and_targets_are_checked :: proc(t: ^testing.T) {
	heads := []string{"G(T / HTTP/1.1", "GET /a\x01b HTTP/1.1", "GET /a\x7fb HTTP/1.1", "GET  HTTP/1.1", "\x00 / HTTP/1.1"}

	for head in heads {
		_, read := parse_head(head)
		testing.expectf(t, read == .malformed, "%q read as %v", head, read)
	}
}

@(test)
a_transfer_encoding_beside_a_length_is_refused :: proc(t: ^testing.T) {
	heads := []string {
		"POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\nContent-Length: 5",
		"POST / HTTP/1.1\r\nContent-Length: 5\r\nTransfer-Encoding: chunked",
		"POST / HTTP/1.1\r\nTransfer-Encoding: gzip\r\nTransfer-Encoding: chunked",
		"POST / HTTP/1.0\r\nTransfer-Encoding: chunked",
	}

	for head in heads {
		_, read := parse_head(head)
		testing.expectf(t, read == .malformed, "%q read as %v", head, read)
	}
}

decode_all :: proc(input: string, limit: int = 1024) -> (body: string, consumed: int, status: Chunk_Status) {
	decoder: Chunk_Decoder
	decoded := make([dynamic]byte, context.temp_allocator)

	consumed, status = decode_chunks(&decoder, transmute([]byte)input, limit, &decoded)

	return string(decoded[:]), consumed, status
}

@(test)
a_single_chunk_is_decoded :: proc(t: ^testing.T) {
	body, consumed, status := decode_all("5\r\nhello\r\n0\r\n\r\n")

	testing.expect_value(t, status, Chunk_Status.done)
	testing.expect_value(t, body, "hello")
	testing.expect_value(t, consumed, 15)
}

@(test)
several_chunks_are_joined :: proc(t: ^testing.T) {
	body, _, status := decode_all("3\r\nabc\r\nA\r\n0123456789\r\nb\r\nhello world\r\n0\r\n\r\n")

	testing.expect_value(t, status, Chunk_Status.done)
	testing.expect_value(t, body, "abc0123456789hello world")
}

@(test)
chunk_extensions_are_ignored :: proc(t: ^testing.T) {
	body, _, status := decode_all("3;name=value\r\nabc\r\n0;last\r\n\r\n")

	testing.expect_value(t, status, Chunk_Status.done)
	testing.expect_value(t, body, "abc")
}

@(test)
trailers_are_discarded :: proc(t: ^testing.T) {
	body, consumed, status := decode_all("3\r\nabc\r\n0\r\nX-One: 1\r\nX-Two: 2\r\n\r\n")

	testing.expect_value(t, status, Chunk_Status.done)
	testing.expect_value(t, body, "abc")
	testing.expect_value(t, consumed, 33)
}

@(test)
bytes_after_the_terminator_are_left_for_the_next_request :: proc(t: ^testing.T) {
	message := "2\r\nhi\r\n0\r\n\r\n"
	body, consumed, status := decode_all(strings.concatenate({message, "GET / HTTP/1.1\r\n"}, context.temp_allocator))

	testing.expect_value(t, status, Chunk_Status.done)
	testing.expect_value(t, body, "hi")
	testing.expect_value(t, consumed, len(message))
}

@(test)
input_split_anywhere_decodes_the_same :: proc(t: ^testing.T) {
	message := "3;x=1\r\nabc\r\n4\r\nwxyz\r\n0\r\nX-Note: a\r\n\r\nGET"
	bytes := transmute([]byte)message

	for split in 0 ..< len(bytes) - len("GET") {
		decoder: Chunk_Decoder
		decoded := make([dynamic]byte, context.temp_allocator)

		first, first_status := decode_chunks(&decoder, bytes[:split], 1024, &decoded)
		testing.expectf(t, first == split && first_status == .need_more, "split %d: first half gave %d, %v", split, first, first_status)

		second, status := decode_chunks(&decoder, bytes[split:], 1024, &decoded)
		testing.expectf(t, status == .done, "split %d ended %v", split, status)
		testing.expectf(t, string(decoded[:]) == "abcwxyz", "split %d decoded %q", split, string(decoded[:]))
		testing.expectf(t, split + second == len(bytes) - 3, "split %d consumed %d", split, split + second)
	}
}

@(test)
malformed_chunk_framing_is_refused :: proc(t: ^testing.T) {
	inputs := []string {
		"\r\nabc\r\n0\r\n\r\n",
		"g\r\nabc\r\n0\r\n\r\n",
		"-1\r\nabc\r\n0\r\n\r\n",
		" 3\r\nabc\r\n0\r\n\r\n",
		";ext\r\nabc\r\n0\r\n\r\n",
		"3\nabc\r\n0\r\n\r\n",
		"3;ext\nabc\r\n0\r\n\r\n",
		"1\r\nxy\r\n0\r\n\r\n",
		"1\r\nx\n0\r\n\r\n",
		"1\r\nx\r0\r\n\r\n",
		"0\r\nX-Note: a\nX-More: b\r\n\r\n",
		"0\r\n\n",
	}

	for input in inputs {
		_, _, status := decode_all(input)
		testing.expectf(t, status == .malformed, "%q ended %v", input, status)
	}
}

@(test)
a_body_over_the_limit_is_refused_at_once :: proc(t: ^testing.T) {
	_, _, status := decode_all("5\r\nhello\r\n0\r\n\r\n", 4)
	testing.expect_value(t, status, Chunk_Status.too_large)

	_, _, status = decode_all("3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n", 4)
	testing.expect_value(t, status, Chunk_Status.too_large)

	_, consumed, refused := decode_all("ffffffffffffffffffff\r\n", 1024)
	testing.expect_value(t, refused, Chunk_Status.too_large)
	testing.expect(t, consumed < 20)

	_, _, status = decode_all("4\r\nabcd\r\n0\r\n\r\n", 4)
	testing.expect_value(t, status, Chunk_Status.done)
}

@(test)
a_long_size_line_is_refused :: proc(t: ^testing.T) {
	long_extension, _ := strings.repeat("e", MAX_CHUNK_LINE_BYTES, context.temp_allocator)

	_, _, status := decode_all(strings.concatenate({"1;", long_extension, "\r\nx\r\n0\r\n\r\n"}, context.temp_allocator))
	testing.expect_value(t, status, Chunk_Status.malformed)

	_, _, status = decode_all(strings.concatenate({"1;", long_extension[3:], "\r\nx\r\n0\r\n\r\n"}, context.temp_allocator))
	testing.expect_value(t, status, Chunk_Status.done)
}

@(test)
long_trailers_are_refused :: proc(t: ^testing.T) {
	trailer, _ := strings.repeat("X-Note: t\r\n", MAX_HEAD_BYTES / 10, context.temp_allocator)

	_, _, status := decode_all(strings.concatenate({"0\r\n", trailer, "\r\n"}, context.temp_allocator))
	testing.expect_value(t, status, Chunk_Status.malformed)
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
a_not_modified_response_has_no_content_length :: proc(t: ^testing.T) {
	head := string(response_head(Response{status = .Not_Modified}, 0))

	testing.expect(t, strings.has_prefix(head, "HTTP/1.1 304 Not Modified\r\n"))
	testing.expect(t, !strings.contains(head, "content-length"))
}

@(test)
a_stream_of_unknown_length_has_no_content_length :: proc(t: ^testing.T) {
	head := string(response_head(Response{status = .OK, close = true}, nil))

	testing.expect(t, !strings.contains(head, "content-length"))
}

@(test)
a_single_well_formed_request_id_is_kept :: proc(t: ^testing.T) {
	server := Server{new_request_id = proc(_: runtime.Allocator) -> string { return "GENERATED" }}

	Case :: struct {
		head:     string,
		expected: string,
	}

	cases := []Case {
		{"GET / HTTP/1.1\r\nX-Request-Id: proxy-42:a.b_C", "proxy-42:a.b_C"},
		{"GET / HTTP/1.1\r\nx-request-id:  nginx.0123456789abcdef ", "nginx.0123456789abcdef"},
		{"GET / HTTP/1.1", "GENERATED"},
		{"GET / HTTP/1.1\r\nX-Request-Id: ", "GENERATED"},
		{"GET / HTTP/1.1\r\nX-Request-Id: proxy 42", "GENERATED"},
		{"GET / HTTP/1.1\r\nX-Request-Id: proxy/42", "GENERATED"},
		{strings.concatenate({"GET / HTTP/1.1\r\nX-Request-Id: ", strings.repeat("a", 65, context.temp_allocator)}, context.temp_allocator), "GENERATED"},
		{"GET / HTTP/1.1\r\nX-Request-Id: proxy-1\r\nX-Request-Id: proxy-2", "GENERATED"},
		{"GET / HTTP/1.1\r\nX-Request-Id: proxy-1\r\nX-Request-Id: proxy-1", "GENERATED"},
	}

	for test_case in cases {
		request, read := parse_head(test_case.head)
		testing.expectf(t, request_id(&server, request, read) == test_case.expected, "%q gives %q", test_case.head, request_id(&server, request, read))
	}

	testing.expect(t, is_request_id(strings.repeat("a", 64, context.temp_allocator)))
}

// net.set_option passes a buffer size wrongly in this Odin release, so the size is set directly.
shrink_buffer :: proc(socket: net.TCP_Socket, buffer: posix.Sock_Option) {
	size: i32 = 4096
	posix.setsockopt(posix.FD(socket), posix.SOL_SOCKET, buffer, &size, size_of(size))
}

// The peer never reads, so the cut-off comes from the deadline, well before the stall timeout.
@(test)
a_response_not_taken_by_its_deadline_is_cut_off :: proc(t: ^testing.T) {
	listener, listen_err := net.listen_tcp(net.Endpoint{net.IP4_Loopback, 0})
	if !testing.expect(t, listen_err == nil, "cannot listen on loopback") {
		return
	}
	defer net.close(listener)
	shrink_buffer(listener, .RCVBUF)

	endpoint, _ := net.bound_endpoint(listener)
	socket, dial_err := net.dial_tcp(endpoint)
	if !testing.expect(t, dial_err == nil, "cannot connect to the listener") {
		return
	}
	defer net.close(socket)
	shrink_buffer(socket, .SNDBUF)

	peer, _, accept_err := net.accept_tcp(listener)
	if !testing.expect(t, accept_err == nil, "cannot accept the connection") {
		return
	}
	defer net.close(peer)

	connection := Connection{socket = socket, limits = Limits{response = 200 * time.Millisecond}}
	response := Response{status = .OK, body = strings.builder_make(context.temp_allocator)}
	strings.write_string(&response.body, strings.repeat("x", 4 << 20, context.temp_allocator))

	started := time.tick_now()
	sent := write_response(&connection, Request{}, &response)
	took := time.tick_since(started)

	testing.expect(t, !sent, "a response the peer never read was sent in full")
	testing.expectf(t, took >= 200 * time.Millisecond && took < RESPONSE_SEND_TIMEOUT / 2, "the response was cut off after %v", took)
}

@(test)
a_response_head_names_its_request :: proc(t: ^testing.T) {
	head := string(response_head(Response{status = .Permanent_Redirect, request_id = "proxy-42"}, 0))

	testing.expect(t, strings.contains(head, "\r\nx-request-id: proxy-42\r\n"), head)
}
