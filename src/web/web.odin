// Package web adapts the core to the outside world: HTTP routes, SSE
// streams, JSON wire mapping, cookies, SSR templates.
// Depends on core; core must never depend on web.
package web

import "core:encoding/json"
import "core:fmt"
import "core:net"
import "core:time"

import http "deps:odin-http"

import "../core"

LANDING_PAGE :: `<!doctype html><title>cudgelvtt</title>`
BIND_ATTEMPTS :: 20
BIND_RETRY_DELAY :: 100 * time.Millisecond
CREATION_BODY_LIMIT :: 64 * 1024

Web_State :: struct {
	chambers:        ^core.Chambers,
	public_base_url: string,
}

Chamber_Created_Body :: struct {
	id:   string,
	obol: string,
	url:  string,
}

Error_Body :: struct {
	error: string,
}

Creation_Request :: struct {
	state:    ^Web_State,
	response: ^http.Response,
}

serve :: proc(chambers: ^core.Chambers, public_base_url: string, endpoint: net.Endpoint) -> net.Network_Error {
	state := Web_State{chambers, public_base_url}

	router: http.Router
	http.router_init(&router)
	http.route_get(&router, "/", http.handler(handle_landing_page))
	http.route_post(&router, "/chambers", http.Handler{user_data = &state, handle = handle_create_chamber})

	options := http.Default_Server_Opts
	options.thread_count = 1

	server: http.Server
	listen_with_retry(&server, endpoint, options) or_return
	http.server_shutdown_on_interrupt(&server)

	fmt.printfln("cudgelvtt: listening on %s", net.endpoint_to_string(endpoint, context.temp_allocator))

	return http.serve(&server, http.router_handler(&router))
}

@(private = "file")
listen_with_retry :: proc(server: ^http.Server, endpoint: net.Endpoint, options: http.Server_Opts) -> (err: net.Network_Error) {
	for _ in 0 ..< BIND_ATTEMPTS {
		server^ = {}
		err = http.listen(server, endpoint, options)

		if err != net.Bind_Error.Address_In_Use {
			return err
		}

		time.sleep(BIND_RETRY_DELAY)
	}

	return err
}

@(private = "file")
handle_landing_page :: proc(_: ^http.Request, response: ^http.Response) {
	http.respond_html(response, LANDING_PAGE)
}

@(private = "file")
handle_create_chamber :: proc(handler: ^http.Handler, request: ^http.Request, response: ^http.Response) {
	creation := new_clone(Creation_Request{(^Web_State)(handler.user_data), response}, context.temp_allocator)

	http.body(request, CREATION_BODY_LIMIT, creation, on_creation_body)
}

@(private = "file")
on_creation_body :: proc(user_data: rawptr, body: http.Body, err: http.Body_Error) {
	creation := (^Creation_Request)(user_data)
	state, response := creation.state, creation.response

	if err != nil {
		if http.body_error_status(err) == .Payload_Too_Large {
			respond_error(response, "payload_too_large", .Payload_Too_Large)
		} else {
			respond_error(response, "invalid_payload", .Bad_Request)
		}

		return
	}

	name, payload_ok := parse_creation_body(body)
	if !payload_ok {
		respond_error(response, "invalid_payload", .Bad_Request)
		return
	}

	created, rejection := core.create_chamber(state.chambers, name, context.temp_allocator)

	switch rejection {
	case .none:
		url := fmt.tprintf("%s/c/%s", state.public_base_url, created.id)
		http.respond_json(response, Chamber_Created_Body{created.id, created.obol, url}, .Created)

	case .invalid_name:
		respond_error(response, "invalid_name", .Unprocessable_Content)

	case .chamber_limit:
		respond_error(response, "chamber_limit", .Too_Many_Requests)

	case .storage_failed:
		http.respond(response, http.Status.Internal_Server_Error)
	}
}

@(private = "file")
parse_creation_body :: proc(body: string) -> (name: Maybe(string), ok: bool) {
	if !json_within_depth(body) {
		return nil, false
	}

	context.allocator = context.temp_allocator

	parser := json.make_parser_from_string(body, JSON_BODY_SPECIFICATION, allocator = context.temp_allocator)

	value, err := json.parse_value(&parser)
	if err != nil || parser.curr_token.kind != .EOF {
		return nil, false
	}

	fields := value.(json.Object) or_return

	supplied, present := fields["name"]
	if !present {
		return nil, true
	}

	text := supplied.(json.String) or_return

	return text, true
}

@(private = "file")
respond_error :: proc(response: ^http.Response, code: string, status: http.Status) {
	http.respond_json(response, Error_Body{code}, status)
}
