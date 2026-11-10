package main

import "core:fmt"
import "core:net"
import "core:strconv"
import "core:strings"
import "core:sync"
import "core:sys/linux"
import "core:thread"
import "core:time"

MAX_HEAD_BYTES :: 16 * 1024
MAX_CONNECTIONS :: 1024
RECEIVE_BLOCK_BYTES :: 4096
IDLE_TIMEOUT :: 60 * time.Second
RESPONSE_SEND_TIMEOUT :: 10 * time.Second
REFUSED_BODY_DRAIN_BYTES :: 256 * 1024
REFUSED_BODY_DRAIN_TIMEOUT :: 1 * time.Second
BIND_ATTEMPTS :: 20
BIND_RETRY_DELAY :: 100 * time.Millisecond
HEAD_END :: "\r\n\r\n"

Connection :: struct {
	socket:   net.TCP_Socket,
	received: [dynamic]byte,
}

Request :: struct {
	method:         string,
	path:           string,
	is_http_1_1:    bool,
	headers:        map[string]string,
	content_length: int,
	body_was_read:  bool,
	connection:     ^Connection,
}

// A handler that streams sets `taken_over` and writes to the socket itself; the connection then
// closes when the handler returns.
Response :: struct {
	status:       int,
	content_type: string,
	body:         strings.Builder,
	close:        bool,
	taken_over:   bool,
}

Body_Error :: enum {
	none,
	too_large,
	incomplete,
}

Handler :: #type proc(user_data: rawptr, request: ^Request, response: ^Response)

Server :: struct {
	listener:    net.TCP_Socket,
	handler:     Handler,
	user_data:   rawptr,
	connections: int,
}

@(private = "file")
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

		thread.create_and_start_with_poly_data2(server, socket, serve_connection, self_cleanup = true)
	}
}

@(private = "file")
serve_connection :: proc(server: ^Server, socket: net.TCP_Socket) {
	connection := Connection{socket, make([dynamic]byte)}

	defer {
		net.close(socket)
		delete(connection.received)
		sync.atomic_sub(&server.connections, 1)
		free_all(context.temp_allocator)
	}

	net.set_option(socket, .TCP_Nodelay, true)
	net.set_option(socket, .Receive_Timeout, IDLE_TIMEOUT)
	net.set_option(socket, .Send_Timeout, RESPONSE_SEND_TIMEOUT)

	for {
		free_all(context.temp_allocator)

		request, read := read_head(&connection)
		response := Response {
			status = 200,
			body   = strings.builder_make(context.temp_allocator),
		}

		switch read {
		case .parsed:
			server.handler(server.user_data, &request, &response)

		case .closed:
			return

		case .malformed:
			response.status, response.close = 400, true

		case .too_large:
			response.status, response.close = 431, true

		case .unsupported_encoding:
			response.status, response.close = 501, true
		}

		if response.taken_over {
			return
		}

		body_left_unread := request.content_length > 0 && !request.body_was_read
		if body_left_unread || !request.is_http_1_1 || strings.equal_fold(request.headers["connection"], "close") {
			response.close = true
		}

		if !write_response(socket, response) {
			return
		}

		if response.close {
			drain_refused_body(socket)
			return
		}
	}
}

@(private = "file")
read_head :: proc(connection: ^Connection) -> (request: Request, read: Head_Read) {
	request.connection = connection

	head_length := -1
	for head_length < 0 {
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

	lines := strings.split(head, "\r\n", context.temp_allocator)
	request_line := strings.split(lines[0], " ", context.temp_allocator)
	if len(request_line) != 3 || (request_line[2] != "HTTP/1.1" && request_line[2] != "HTTP/1.0") {
		return request, .malformed
	}

	request.method = request_line[0]
	request.path, _, _ = strings.partition(request_line[1], "?")
	request.is_http_1_1 = request_line[2] == "HTTP/1.1"
	request.headers = make(map[string]string, context.temp_allocator)

	for line in lines[1:] {
		separator := strings.index_byte(line, ':')
		if separator <= 0 || line[0] == ' ' || line[0] == '\t' {
			return request, .malformed
		}

		name := strings.to_lower(line[:separator], context.temp_allocator)
		value := strings.trim(line[separator + 1:], " \t")

		if earlier, repeated := request.headers[name]; repeated && name == "content-length" && earlier != value {
			return request, .malformed
		}

		request.headers[name] = value
	}

	if "transfer-encoding" in request.headers {
		return request, .unsupported_encoding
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

// The body lives in the request's temp allocator. A body over the limit is left unread, and the
// connection closes after the response.
read_body :: proc(request: ^Request, limit: int) -> (body: []byte, err: Body_Error) {
	connection := request.connection

	if request.content_length > limit {
		return nil, .too_large
	}

	expects_continue := strings.equal_fold(request.headers["expect"], "100-continue")
	if expects_continue && request.is_http_1_1 && len(connection.received) == 0 {
		net.send_tcp(connection.socket, transmute([]byte)string("HTTP/1.1 100 Continue\r\n\r\n"))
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
receive_more :: proc(connection: ^Connection) -> bool {
	block: [RECEIVE_BLOCK_BYTES]byte

	count, err := net.recv_tcp(connection.socket, block[:])
	if err != nil || count == 0 {
		return false
	}

	append(&connection.received, ..block[:count])

	return true
}

@(private = "file")
write_response :: proc(socket: net.TCP_Socket, response: Response) -> bool {
	head := strings.builder_make(context.temp_allocator)
	fmt.sbprintf(&head, "HTTP/1.1 %d %s\r\n", response.status, reason_phrase(response.status))

	if response.content_type != "" {
		fmt.sbprintf(&head, "content-type: %s\r\n", response.content_type)
	}

	if response.close {
		strings.write_string(&head, "connection: close\r\n")
	}

	fmt.sbprintf(&head, "content-length: %d\r\n\r\n", strings.builder_len(response.body))
	strings.write_bytes(&head, response.body.buf[:])

	_, err := net.send_tcp(socket, head.buf[:])

	return err == nil
}

// Closing with request bytes still unread resets the connection and can destroy the response on
// its way out, so the write side closes first and the peer gets a moment to finish sending.
@(private = "file")
drain_refused_body :: proc(socket: net.TCP_Socket) {
	linux.shutdown(linux.Fd(socket), .WR)
	net.set_option(socket, .Receive_Timeout, REFUSED_BODY_DRAIN_TIMEOUT)

	block: [RECEIVE_BLOCK_BYTES]byte
	for drained := 0; drained < REFUSED_BODY_DRAIN_BYTES; {
		count, err := net.recv_tcp(socket, block[:])
		if err != nil || count == 0 {
			return
		}

		drained += count
	}
}

@(private = "file")
reason_phrase :: proc(status: int) -> string {
	switch status {
	case 200:
		return "OK"
	case 400:
		return "Bad Request"
	case 401:
		return "Unauthorized"
	case 404:
		return "Not Found"
	case 409:
		return "Conflict"
	case 413:
		return "Content Too Large"
	case 422:
		return "Unprocessable Content"
	case 429:
		return "Too Many Requests"
	case 431:
		return "Request Header Fields Too Large"
	case 500:
		return "Internal Server Error"
	case 501:
		return "Not Implemented"
	}

	return "Status"
}
