// Package httpd is a small blocking HTTP/1.1 server: one thread per connection, so a handler may
// block and a slow peer only ever holds up itself (ADR 0020). It knows nothing of the domain.
package httpd

import "base:runtime"
import "core:fmt"
import "core:math"
import "core:net"
import "core:strconv"
import "core:strings"
import "core:sync"
import "core:sys/linux"
import "core:sys/posix"
import "core:thread"
import "core:time"

import "../logfmt"

MAX_HEAD_BYTES :: 16 * 1024
MAX_CONNECTIONS :: 1024
RECEIVE_BLOCK_BYTES :: 4096
RESPONSE_SEND_TIMEOUT :: 10 * time.Second
REFUSED_BODY_DRAIN_BYTES :: 16 << 20
REFUSED_BODY_DRAIN_TIMEOUT :: 1 * time.Second
BIND_ATTEMPTS :: 20
BIND_RETRY_DELAY :: 100 * time.Millisecond
HEAD_END :: "\r\n\r\n"
REQUEST_ID_HEADER :: "x-request-id"
MAX_REQUEST_ID_LENGTH :: 64

// How long a peer may take to deliver a request and to take its response ([MEM-5] to [MEM-5e]).
// An event stream is bound by none of them once its head has arrived.
Limits :: struct {
	// The longest wait for a byte, before a request as within one.
	read:     time.Duration,
	// From a request's first byte to the end of its head.
	head:     time.Duration,
	// From the end of a request's head to the end of its body, and from an answer to the close after it.
	body:     time.Duration,
	// From a response's first byte to its last.
	response: time.Duration,
}

Connection :: struct {
	socket:   net.TCP_Socket,
	received: [dynamic]byte,
	limits:   Limits,
	// While a head or a body is read, no receive waits past it.
	deadline: Maybe(time.Tick),
	// A receive ran out of time, so the request it was reading gets no response.
	expired:  bool,
}

Status :: enum int {
	OK                              = 200,
	Created                         = 201,
	See_Other                       = 303,
	Not_Modified                    = 304,
	Permanent_Redirect              = 308,
	Bad_Request                     = 400,
	Unauthorized                    = 401,
	Forbidden                       = 403,
	Not_Found                       = 404,
	Conflict                        = 409,
	Payload_Too_Large               = 413,
	Unsupported_Media_Type          = 415,
	Unprocessable_Content           = 422,
	Too_Many_Requests               = 429,
	Request_Header_Fields_Too_Large = 431,
	Internal_Server_Error           = 500,
	Not_Implemented                 = 501,
}

Header :: struct {
	name:  string,
	value: string,
}

Request :: struct {
	method:         string,
	path:           string,
	is_head:        bool,
	is_http_1_1:    bool,
	headers:        map[string]string,
	content_length: int,
	is_chunked:     bool,
	body_was_read:  bool,
	body_deadline:  time.Tick,
	connection:     ^Connection,
	// The request's id ([API-9]); `id_repeated` tells parsing found more than one X-Request-Id.
	id:             string,
	id_repeated:    bool,
}

// Headers and body live in the request's temp allocator. A handler that streams calls
// begin_stream and writes the body to the socket itself by `deadline`; `sent` then tells the
// server so, and `cut_off` that the peer did not take it in time.
Response :: struct {
	status:     Status,
	headers:    [dynamic]Header,
	body:       strings.Builder,
	close:      bool,
	sent:       bool,
	cut_off:    bool,
	deadline:   time.Tick,
	request_id: string,
}

Send_End :: enum {
	sent,
	stalled,
	expired,
	closed,
}

Body_Error :: enum {
	none,
	too_large,
	incomplete,
	malformed,
}

Handler :: #type proc(user_data: rawptr, request: ^Request, response: ^Response)

// Draws the id of a request that brings no usable one of its own ([API-9c]).
Request_Id_Source :: #type proc(allocator: runtime.Allocator) -> string

Server :: struct {
	listener:       net.TCP_Socket,
	handler:        Handler,
	user_data:      rawptr,
	new_request_id: Request_Id_Source,
	limits:         Limits,
	connections:    int,
}

@(private)
Head_Read :: enum {
	parsed,
	closed,
	malformed,
	too_large,
	unsupported_encoding,
}

listen :: proc(server: ^Server, endpoint: net.Endpoint) -> (err: net.Network_Error) {
	for _ in 0 ..< BIND_ATTEMPTS {
		server.listener, err = net.listen_tcp(endpoint)

		if err != net.Bind_Error.Address_In_Use {
			return err
		}

		time.sleep(BIND_RETRY_DELAY)
	}

	return err
}

// Every connection gets a thread of its own, so a slow peer only ever holds up itself.
serve :: proc(server: ^Server) {
	for {
		socket, _, err := net.accept_tcp(server.listener)
		if err != nil {
			continue
		}

		if sync.atomic_add(&server.connections, 1) >= MAX_CONNECTIONS {
			sync.atomic_sub(&server.connections, 1)
			net.close(socket)
			continue
		}

		thread.create_and_start_with_poly_data2(server, socket, serve_connection, init_context = context, self_cleanup = true)
	}
}

@(private = "file")
serve_connection :: proc(server: ^Server, socket: net.TCP_Socket) {
	connection := Connection{socket = socket, received = make([dynamic]byte), limits = server.limits}

	defer {
		net.close(socket)
		delete(connection.received)
		sync.atomic_sub(&server.connections, 1)
		release_thread_temp_allocator()
	}

	net.set_option(socket, .TCP_Nodelay, true)
	net.set_option(socket, .Send_Timeout, RESPONSE_SEND_TIMEOUT)

	for {
		free_all(context.temp_allocator)

		request, read := read_head(&connection)
		if read == .closed || !serve_request(server, &connection, &request, read) {
			return
		}
	}
}

// Every line logged while the request is served names its id ([CONF-4e]). Returns whether the
// connection carries another request.
@(private = "file")
serve_request :: proc(server: ^Server, connection: ^Connection, request: ^Request, read: Head_Read) -> (keep_open: bool) {
	request.id = request_id(server, request^, read)

	log_scope: logfmt.Scope
	context.logger = logfmt.with_request(context.logger, &log_scope, request.id)

	response := Response {
		status     = .OK,
		headers    = make([dynamic]Header, context.temp_allocator),
		body       = strings.builder_make(context.temp_allocator),
		request_id = request.id,
	}

	switch read {
	case .parsed:
		server.handler(server.user_data, request, &response)

	case .closed:
		return false

	case .malformed:
		response.status, response.close = .Bad_Request, true

	case .too_large:
		response.status, response.close = .Request_Header_Fields_Too_Large, true

	case .unsupported_encoding:
		response.status, response.close = .Not_Implemented, true
	}

	if connection.expired || response.cut_off {
		return false
	}

	if must_close(request^) {
		response.close = true
	}

	if !response.sent && !write_response(connection, request^, &response) {
		return false
	}

	if response.close {
		drain_refused_body(connection)
		return false
	}

	return true
}

// A request's own id is kept when it brings exactly one well-formed X-Request-Id ([API-9b]).
@(private)
request_id :: proc(server: ^Server, request: Request, read: Head_Read) -> string {
	if read == .parsed && !request.id_repeated {
		if given, present := request.headers[REQUEST_ID_HEADER]; present && is_request_id(given) {
			return given
		}
	}

	return server.new_request_id(context.temp_allocator)
}

@(private)
is_request_id :: proc(text: string) -> bool {
	if len(text) == 0 || len(text) > MAX_REQUEST_ID_LENGTH {
		return false
	}

	for character in transmute([]byte)text {
		switch character {
		case 'A' ..= 'Z', 'a' ..= 'z', '0' ..= '9', '.', '_', ':', '-':

		case:
			return false
		}
	}

	return true
}

// A thread started with an init context keeps its temp allocator past its end unless it frees it.
@(private = "file")
release_thread_temp_allocator :: proc() {
	if context.temp_allocator.data == &runtime.global_default_temp_allocator_data {
		runtime.default_temp_allocator_destroy(&runtime.global_default_temp_allocator_data)
	}
}

@(private = "file")
must_close :: proc(request: Request) -> bool {
	has_body := request.content_length > 0 || request.is_chunked
	body_left_unread := has_body && !request.body_was_read

	return body_left_unread || !request.is_http_1_1 || equal_ascii_fold(request.headers["connection"], "close")
}

// The head clock starts at the request's first byte, so the wait for a request is bound by the read
// timeout alone ([MEM-5], [MEM-5b]). The body clock starts where the head ends ([MEM-5c]).
@(private = "file")
read_head :: proc(connection: ^Connection) -> (request: Request, read: Head_Read) {
	defer connection.deadline = nil

	head_length := -1
	for head_length < 0 {
		if connection.deadline == nil && len(connection.received) > 0 {
			connection.deadline = time.tick_add(time.tick_now(), connection.limits.head)
		}

		head_length = strings.index(string(connection.received[:]), HEAD_END)
		if head_length >= 0 {
			break
		}

		if len(connection.received) >= MAX_HEAD_BYTES {
			return request, .too_large
		}

		if !receive_more(connection) {
			return request, .closed
		}
	}

	head := strings.clone(string(connection.received[:head_length]), context.temp_allocator)
	remove_range(&connection.received, 0, head_length + len(HEAD_END))

	request, read = parse_head(head)
	request.connection = connection
	request.body_deadline = time.tick_add(time.tick_now(), connection.limits.body)

	return request, read
}

// The request borrows `head` and the temp allocator.
@(private)
parse_head :: proc(head: string) -> (request: Request, read: Head_Read) {
	lines := strings.split(head, "\r\n", context.temp_allocator)
	request_line := strings.split(lines[0], " ", context.temp_allocator)
	if len(request_line) != 3 || !is_token(request_line[0]) || !is_target(request_line[1]) {
		return request, .malformed
	}

	if request_line[2] != "HTTP/1.1" && request_line[2] != "HTTP/1.0" {
		return request, .malformed
	}

	request.method = request_line[0]
	request.is_head = request.method == "HEAD"
	request.path, _, _ = strings.partition(request_line[1], "?")
	request.is_http_1_1 = request_line[2] == "HTTP/1.1"
	request.headers = make(map[string]string, context.temp_allocator)
	repeated_coding := false

	for line in lines[1:] {
		separator := strings.index_byte(line, ':')
		if separator <= 0 || !is_token(line[:separator]) {
			return request, .malformed
		}

		name := strings.to_lower(line[:separator], context.temp_allocator)
		value := strings.trim(line[separator + 1:], " \t")

		if has_control_byte(value) {
			return request, .malformed
		}

		if _, repeated := request.headers[name]; repeated && name == "transfer-encoding" {
			repeated_coding = true
		}

		if _, repeated := request.headers[name]; repeated && name == REQUEST_ID_HEADER {
			request.id_repeated = true
		}

		if earlier, repeated := request.headers[name]; repeated && name == "content-length" && earlier != value {
			return request, .malformed
		}

		request.headers[name] = value
	}

	if coding, has_coding := request.headers["transfer-encoding"]; has_coding {
		return request, parse_transfer_encoding(&request, coding, repeated_coding)
	}

	if length, has_length := request.headers["content-length"]; has_length {
		parsed, length_ok := parse_content_length(length)
		if !length_ok {
			return request, .malformed
		}

		request.content_length = parsed
	}

	return request, .parsed
}

// Only `chunked` is supported. A request that names a length as well cannot be framed
// unambiguously, so it is refused rather than guessed at.
@(private = "file")
parse_transfer_encoding :: proc(request: ^Request, coding: string, repeated: bool) -> Head_Read {
	if repeated || "content-length" in request.headers || !request.is_http_1_1 {
		return .malformed
	}

	if !equal_ascii_fold(coding, "chunked") {
		return .unsupported_encoding
	}

	request.is_chunked = true

	return .parsed
}

// A header name or method: one or more of the characters RFC 9110 allows in a token.
@(private)
is_token :: proc(text: string) -> bool {
	if len(text) == 0 {
		return false
	}

	for character in transmute([]byte)text {
		switch character {
		case 'a' ..= 'z', 'A' ..= 'Z', '0' ..= '9', '!', '#', '$', '%', '&', '\'', '*', '+', '-', '.', '^', '_', '`', '|', '~':

		case:
			return false
		}
	}

	return true
}

// A bare CR or LF inside a value would hide the header after it from a peer that splits lines differently.
@(private = "file")
has_control_byte :: proc(text: string) -> bool {
	for character in transmute([]byte)text {
		if (character < ' ' && character != '\t') || character == 0x7f {
			return true
		}
	}

	return false
}

// Compares without folding Unicode, so no multi-byte letter can pass for an ASCII one.
@(private = "file")
equal_ascii_fold :: proc(text: string, lowercase_expected: string) -> bool {
	if len(text) != len(lowercase_expected) {
		return false
	}

	for index in 0 ..< len(text) {
		character := text[index]
		if character >= 'A' && character <= 'Z' {
			character += 'a' - 'A'
		}

		if character != lowercase_expected[index] {
			return false
		}
	}

	return true
}

@(private = "file")
is_target :: proc(text: string) -> bool {
	for character in transmute([]byte)text {
		if character <= ' ' || character == 0x7f {
			return false
		}
	}

	return len(text) > 0
}

@(private = "file")
parse_content_length :: proc(text: string) -> (length: int, ok: bool) {
	if len(text) == 0 || len(text) > 15 {
		return 0, false
	}

	for character in text {
		if character < '0' || character > '9' {
			return 0, false
		}
	}

	return strconv.parse_int(text, 10)
}

// The body lives in the request's temp allocator. A body over the limit stops the read there, and the
// connection closes after the response. Of a Content-Length body nothing is read; a chunked body is
// read up to the limit.
read_body :: proc(request: ^Request, limit: int) -> (body: []byte, err: Body_Error) {
	connection := request.connection
	connection.deadline = request.body_deadline
	defer connection.deadline = nil

	if !request.is_chunked && request.content_length > limit {
		return nil, .too_large
	}

	expects_continue := equal_ascii_fold(request.headers["expect"], "100-continue")
	if expects_continue && request.is_http_1_1 && len(connection.received) == 0 {
		net.send_tcp(connection.socket, transmute([]byte)string("HTTP/1.1 100 Continue\r\n\r\n"))
	}

	if request.is_chunked {
		return read_chunked_body(request, limit)
	}

	for len(connection.received) < request.content_length {
		if !receive_more(connection) {
			return nil, .incomplete
		}
	}

	body = make([]byte, request.content_length, context.temp_allocator)
	copy(body, connection.received[:request.content_length])
	remove_range(&connection.received, 0, request.content_length)
	request.body_was_read = true

	return body, .none
}

@(private = "file")
read_chunked_body :: proc(request: ^Request, limit: int) -> (body: []byte, err: Body_Error) {
	connection := request.connection
	decoder: Chunk_Decoder
	decoded := make([dynamic]byte, context.temp_allocator)

	for {
		consumed, status := decode_chunks(&decoder, connection.received[:], limit, &decoded)
		remove_range(&connection.received, 0, consumed)

		switch status {
		case .need_more:
			if !receive_more(connection) {
				return nil, .incomplete
			}

		case .done:
			request.body_was_read = true
			return decoded[:], .none

		case .malformed:
			return nil, .malformed

		case .too_large:
			return nil, .too_large
		}
	}
}

// Waits for more bytes for the read timeout at most, and never past the connection's deadline.
@(private = "file")
receive_more :: proc(connection: ^Connection) -> bool {
	until := time.tick_add(time.tick_now(), connection.limits.read)
	if deadline, bounded := connection.deadline.?; bounded {
		until = earlier(until, deadline)
	}

	if !wait_readable(connection.socket, until) {
		connection.expired = true
		return false
	}

	block: [RECEIVE_BLOCK_BYTES]byte

	count, err := net.recv_tcp(connection.socket, block[:])
	if err != nil || count == 0 {
		return false
	}

	append(&connection.received, ..block[:count])

	return true
}

// False once `until` passes with nothing to read.
@(private = "file")
wait_readable :: proc(socket: net.TCP_Socket, until: time.Tick) -> bool {
	readable := [1]linux.Poll_Fd{{fd = linux.Fd(socket), events = {.IN}}}

	for {
		left := time.tick_diff(time.tick_now(), until)
		if left <= 0 {
			return false
		}

		ready, errno := linux.poll(readable[:], poll_milliseconds(left))
		if errno == .EINTR || (errno == .NONE && ready == 0) {
			continue
		}

		return errno == .NONE
	}
}

@(private = "file")
earlier :: proc(a, b: time.Tick) -> time.Tick {
	return time.tick_diff(a, b) < 0 ? b : a
}

// Rounds up, so a wait that polls out has really passed.
@(private = "file")
poll_milliseconds :: proc(wait: time.Duration) -> i32 {
	return i32(clamp(math.ceil(time.duration_milliseconds(wait)), 1, f64(max(i32))))
}

set_header :: proc(response: ^Response, name: string, value: string) {
	append(&response.headers, Header{name, value})
}

request_cookie :: proc(request: ^Request, name: string) -> (value: string, found: bool) {
	for pair in strings.split(request.headers["cookie"], ";", context.temp_allocator) {
		candidate, _, rest := strings.partition(strings.trim_space(pair), "=")

		if candidate == name {
			return rest, true
		}
	}

	return "", false
}

// Sends the response head so the handler can write the body itself, by `response.deadline`
// ([MEM-5e]) unless it is an event stream. A body of unknown length ends when the connection closes.
begin_stream :: proc(request: ^Request, response: ^Response, content_length: Maybe(int) = nil) -> bool {
	response.sent = true
	response.deadline = time.tick_add(time.tick_now(), request.connection.limits.response)

	if must_close(request^) || content_length == nil {
		response.close = true
	}

	head := response_head(response^, content_length)
	_, err := net.send_tcp(request.connection.socket, head)
	if err != nil {
		response.close = true
	}

	return err == nil
}

// Waits until the socket takes more, then sends what fits, so `stall_timeout` only expires on a
// peer that accepted nothing for that long, however many bytes there are. A `deadline` bounds the
// whole send, however steadily the peer takes it.
send_within :: proc(socket: net.TCP_Socket, bytes: []byte, stall_timeout: time.Duration, deadline: Maybe(time.Tick) = nil) -> Send_End {
	descriptor := linux.Fd(socket)

	for sent := 0; sent < len(bytes); {
		wait := stall_timeout
		if end, bounded := deadline.?; bounded {
			left := time.tick_diff(time.tick_now(), end)
			if left <= 0 {
				return .expired
			}

			wait = min(wait, left)
		}

		writable := [1]linux.Poll_Fd{{fd = descriptor, events = {.OUT}}}
		ready, poll_errno := linux.poll(writable[:], poll_milliseconds(wait))
		if poll_errno == .EINTR {
			continue
		}

		if ready == 0 {
			if wait < stall_timeout {
				continue
			}

			return .stalled
		}

		count, send_errno := linux.send(descriptor, bytes[sent:], {.NOSIGNAL, .DONTWAIT})
		#partial switch send_errno {
		case .NONE:
			sent += count

		case .EAGAIN, .EINTR:

		case:
			return .closed
		}
	}

	return .sent
}

// Ends a streamed response the peer did not take in time: the connection closes once the handler
// returns, and what the kernel still holds for the peer is dropped.
cut_off :: proc(request: ^Request, response: ^Response) {
	discard_unsent_on_close(request.connection.socket)
	response.close = true
	response.cut_off = true
}

// A peer that stalls or stops reading resyncs or retries from scratch, so the bytes still queued in
// the kernel are worthless: closing with a reset discards them instead of trickling them out first.
discard_unsent_on_close :: proc(socket: net.TCP_Socket) {
	discard_unsent := posix.linger{l_onoff = 1, l_linger = 0}
	posix.setsockopt(posix.FD(socket), posix.SOL_SOCKET, .LINGER, &discard_unsent, size_of(discard_unsent))
}

@(private)
write_response :: proc(connection: ^Connection, request: Request, response: ^Response) -> bool {
	message := response_head(response^, strings.builder_len(response.body))

	if !request.is_head {
		message = append_bytes(message, response.body.buf[:])
	}

	deadline := time.tick_add(time.tick_now(), connection.limits.response)

	switch send_within(connection.socket, message, RESPONSE_SEND_TIMEOUT, deadline) {
	case .sent:
		return true

	case .stalled, .expired:
		discard_unsent_on_close(connection.socket)

	case .closed:
	}

	return false
}

@(private = "file")
append_bytes :: proc(head: []byte, body: []byte) -> []byte {
	message := make([]byte, len(head) + len(body), context.temp_allocator)
	copy(message, head)
	copy(message[len(head):], body)

	return message
}

@(private)
response_head :: proc(response: Response, content_length: Maybe(int)) -> []byte {
	head := strings.builder_make(context.temp_allocator)
	fmt.sbprintf(&head, "HTTP/1.1 %d %s\r\n", int(response.status), reason_phrase(response.status))

	for header in response.headers {
		fmt.sbprintf(&head, "%s: %s\r\n", header.name, header.value)
	}

	if response.request_id != "" {
		fmt.sbprintf(&head, "%s: %s\r\n", REQUEST_ID_HEADER, response.request_id)
	}

	if response.close {
		strings.write_string(&head, "connection: close\r\n")
	}

	if length, known := content_length.?; known && response.status != .Not_Modified {
		fmt.sbprintf(&head, "content-length: %d\r\n", length)
	}

	strings.write_string(&head, "\r\n")

	return head.buf[:]
}

// Closing with request bytes still unread resets the connection and can destroy the response on
// its way out, so the write side closes first and the peer gets a moment to finish sending, until
// the body timeout after the answer at most ([MEM-5d]).
@(private = "file")
drain_refused_body :: proc(connection: ^Connection) {
	socket := connection.socket
	linux.shutdown(linux.Fd(socket), .WR)
	drain_until := time.tick_add(time.tick_now(), connection.limits.body)

	block: [RECEIVE_BLOCK_BYTES]byte
	for drained := 0; drained < REFUSED_BODY_DRAIN_BYTES; {
		if !wait_readable(socket, earlier(time.tick_add(time.tick_now(), REFUSED_BODY_DRAIN_TIMEOUT), drain_until)) {
			return
		}

		count, err := net.recv_tcp(socket, block[:])
		if err != nil || count == 0 {
			return
		}

		drained += count
	}
}

@(private = "file")
reason_phrase :: proc(status: Status) -> string {
	name, _ := fmt.enum_value_to_string(status)
	phrase, _ := strings.replace_all(name, "_", " ", context.temp_allocator)

	return phrase
}
