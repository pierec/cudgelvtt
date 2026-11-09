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

Web_Config :: struct {
	public_base_url:     string,
	session_secret:      []byte,
	session_ttl_seconds: int,
}

Web_State :: struct {
	chambers: ^core.Chambers,
	config:   Web_Config,
}

Chamber_Created_Body :: struct {
	id:   string,
	obol: string,
	url:  string,
}

Joined_Body :: struct {
	client_id: string,
	name:      string,
}

Error_Body :: struct {
	error: string,
}

Join_Request :: struct {
	state:   ^Web_State,
	chamber: core.Stored_Chamber,
}

serve :: proc(chambers: ^core.Chambers, config: Web_Config, endpoint: net.Endpoint) -> net.Network_Error {
	state := Web_State{chambers, config}

	router: http.Router
	http.router_init(&router)
	http.route_get(&router, "/", http.handler(handle_landing_page))
	http.route_post(&router, "/chambers", http.Handler{user_data = &state, handle = handle_create_chamber})
	http.route_get(&router, "/static/([^/]+)", http.handler(handle_static_asset))
	http.route_get(&router, "/c/([^/]+)", http.Handler{user_data = &state, handle = handle_chamber_page})
	http.route_post(&router, "/c/([^/]+)/join", http.Handler{user_data = &state, handle = handle_join})
	http.route_get(&router, "/c/([^/]+)/events", session_only(&state, respond_not_implemented))
	http.route_post(&router, "/c/([^/]+)/ops", session_only(&state, respond_not_implemented))
	http.route_post(&router, "/c/([^/]+)/img", session_only(&state, respond_not_implemented))

	routes := http.router_handler(&router)

	options := http.Default_Server_Opts
	options.thread_count = 1
	options.auto_expect_continue = false

	server: http.Server
	listen_with_retry(&server, endpoint, options) or_return
	http.server_shutdown_on_interrupt(&server)

	fmt.printfln("cudgelvtt: listening on %s", net.endpoint_to_string(endpoint, context.temp_allocator))

	return http.serve(&server, http.middleware_proc(&routes, refuse_bad_framing))
}

@(private = "file")
refuse_bad_framing :: proc(handler: ^http.Handler, request: ^http.Request, response: ^http.Response) {
	transfer_encoding := header_value(request.headers, "transfer-encoding")
	content_length := header_value(request.headers, "content-length")

	if !request_framing_is_valid(transfer_encoding, content_length) {
		http.headers_set_close(&response.headers)
		respond_error(response, "invalid_payload", .Bad_Request)
		return
	}

	next := handler.next.(^http.Handler)
	next.handle(next, request, response)
}

@(private = "file")
header_value :: proc(headers: http.Headers, name: string) -> Maybe(string) {
	if value, present := http.headers_get_unsafe(headers, name); present {
		return value
	}

	return nil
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
	read_json_object(request, response, handler.user_data, on_creation_object)
}

@(private = "file")
on_creation_object :: proc(user_data: rawptr, response: ^http.Response, fields: json.Object) {
	state := (^Web_State)(user_data)

	name: Maybe(string)
	if supplied, present := fields["name"]; present {
		text, is_text := supplied.(json.String)
		if !is_text {
			respond_error(response, "invalid_payload", .Bad_Request)
			return
		}

		name = text
	}

	created, rejection := core.create_chamber(state.chambers, name, context.temp_allocator)

	switch rejection {
	case .none:
		url := fmt.tprintf("%s/c/%s", state.config.public_base_url, created.id)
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
handle_join :: proc(handler: ^http.Handler, request: ^http.Request, response: ^http.Response) {
	state := (^Web_State)(handler.user_data)

	chamber, found := resolve_chamber(state, request, response)
	if !found {
		return
	}

	join := new_clone(Join_Request{state, chamber}, context.temp_allocator)
	read_json_object(request, response, join, on_join_object)
}

@(private = "file")
on_join_object :: proc(user_data: rawptr, response: ^http.Response, fields: json.Object) {
	join := (^Join_Request)(user_data)

	name, name_ok := fields["name"].(json.String)
	obol, obol_ok := fields["obol"].(json.String)
	if !name_ok || !obol_ok {
		respond_error(response, "invalid_payload", .Bad_Request)
		return
	}

	client, rejection := core.join_chamber(join.state.chambers, join.chamber, name, obol, context.temp_allocator)

	switch rejection {
	case .none:
		append(&response.cookies, session_cookie(join.state.config, client, time.now(), context.temp_allocator))
		http.respond_json(response, Joined_Body{client.client_id, client.name})

	case .invalid_obol:
		respond_error(response, "invalid_obol", .Forbidden)

	case .invalid_display_name:
		respond_error(response, "invalid_display_name", .Unprocessable_Content)
	}
}

respond_error :: proc(response: ^http.Response, code: string, status: http.Status) {
	http.respond_json(response, Error_Body{code}, status)
}
