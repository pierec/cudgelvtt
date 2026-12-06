// Package web adapts the core to the outside world: HTTP routes, SSE
// streams, JSON wire mapping, cookies, SSR templates.
// Depends on core; core must never depend on web.
package web

import "base:runtime"
import "core:c/libc"
import "core:crypto"
import "core:encoding/json"
import "core:fmt"
import "core:net"
import "core:strings"
import "core:sync"
import "core:thread"
import "core:time"

import "../core"
import "../httpd"
import "../logfmt"

// The build's version, stamped by the Makefile from VERSION ("dev" for a build it did not stamp).
VERSION :: #config(CUDGEL_VERSION, "dev")

STOP_SIGNAL_POLL_INTERVAL :: 50 * time.Millisecond
REQUEST_ID_LENGTH :: 16

Web_Config :: struct {
	public_base_url:           string,
	session_secret:            []byte,
	session_ttl_seconds:       int,
	keepalive_seconds:         f64,
	sse_write_timeout_seconds: f64,
	source_url:                string,
	limits:                    httpd.Limits,
}

Web_State :: struct {
	chambers: ^core.Chambers,
	gate:     core.Creation_Gate,
	config:   Web_Config,
}

Stop_Handler :: struct {
	user_data: rawptr,
	stop:      proc(user_data: rawptr) -> !,
}

Chamber_Created_Body :: struct {
	id:   string,
	obol: string,
	url:  string,
}

Joined_Body :: struct {
	id:        string,
	client_id: string,
	name:      string,
	url:       string,
}

Renamed_Body :: struct {
	client_id: string,
	name:      string,
}

Error_Body :: struct {
	error: string,
}

// Serves until SIGTERM or SIGINT, then runs on_stop, which is expected to end the process.
serve :: proc(chambers: ^core.Chambers, gate: core.Creation_Gate, config: Web_Config, endpoint: net.Endpoint, on_stop: Stop_Handler) -> net.Network_Error {
	state := Web_State{chambers, gate, config}
	core.install_event_renderer(chambers, sse_event_renderer())

	server := httpd.Server{handler = handle_request, user_data = &state, new_request_id = new_request_id, limits = config.limits}
	httpd.listen(&server, endpoint) or_return

	watch_stop_signals()
	core.sweep_start(chambers, CHAMBER_SWEEP_INTERVAL)

	log_listening(endpoint)

	thread.create_and_start_with_poly_data(&server, httpd.serve, init_context = context)

	for !sync.atomic_load(&stop_requested) {
		time.sleep(STOP_SIGNAL_POLL_INTERVAL)
	}

	on_stop.stop(on_stop.user_data)
}

@(private)
log_listening :: proc(endpoint: net.Endpoint) {
	logfmt.info("server_listening", {"address", net.endpoint_to_string(endpoint, context.temp_allocator)}, {"version", VERSION})
}

// Drawn from the cryptographic source, so ids neither repeat nor tell anything ([API-9c]).
@(private)
new_request_id :: proc(allocator: runtime.Allocator) -> string {
	return core.random_code(crypto.rand_bytes, REQUEST_ID_LENGTH, allocator)
}

@(private = "file")
stop_requested: bool

@(private = "file")
watch_stop_signals :: proc() {
	on_stop_signal :: proc "c" (_: i32) {
		sync.atomic_store(&stop_requested, true)
	}

	libc.signal(libc.SIGTERM, on_stop_signal)
	libc.signal(libc.SIGINT, on_stop_signal)
}

@(private = "file")
handle_request :: proc(user_data: rawptr, request: ^httpd.Request, response: ^httpd.Response) {
	route_request((^Web_State)(user_data), request, response)
	offer_error_page(request, response)
}

@(private = "file")
route_request :: proc(state: ^Web_State, request: ^httpd.Request, response: ^httpd.Response) {
	if refuse_cross_origin_write(state.config, request, response) {
		return
	}

	segments := strings.split(strings.trim_prefix(request.path, "/"), "/", context.temp_allocator)

	reads := request.method == "GET" || request.is_head
	posts := request.method == "POST"

	switch {
	case reads && request.path == "/":
		respond_html(response, render_page(LANDING_PAGE, {}, context.temp_allocator, state.gate.mode, state.config.source_url))

	case posts && request.path == "/chambers":
		handle_create_chamber(state, request, response)

	case posts && request.path == "/join":
		handle_join(state, nil, request, response)

	case reads && len(segments) == 2 && segments[0] == "static":
		handle_static_asset(segments[1], request, response)

	case len(segments) >= 2 && segments[0] == "c" && segments[1] != "":
		handle_chamber_route(state, segments[1], segments[2:], request, response)

	case:
		respond_error(response, "not_found", .Not_Found)
	}
}

@(private = "file")
handle_chamber_route :: proc(state: ^Web_State, id: string, route: []string, request: ^httpd.Request, response: ^httpd.Response) {
	reads := request.method == "GET" || request.is_head
	posts := request.method == "POST"

	switch {
	case reads && len(route) == 0:
		handle_chamber_page(state, id, request, response)

	case reads && len(route) == 1 && route[0] == "join":
		handle_chamber_join_page(state, id, request, response)

	case reads && len(route) == 1 && route[0] == "reveal":
		handle_chamber_reveal_page(state, id, request, response)

	case posts && len(route) == 1 && route[0] == "join":
		handle_join(state, id, request, response)

	case posts && len(route) == 1 && route[0] == "name":
		handle_session_route(state, id, handle_rename, request, response)

	case reads && len(route) == 1 && route[0] == "events":
		handle_session_route(state, id, handle_events, request, response)

	case posts && len(route) == 1 && route[0] == "ops":
		handle_session_route(state, id, handle_ops, request, response)

	case posts && len(route) == 1 && route[0] == "signals":
		handle_session_route(state, id, handle_signals, request, response)

	case posts && len(route) == 1 && route[0] == "img":
		handle_session_route(state, id, handle_image_upload, request, response)

	case reads && len(route) >= 2 && route[0] == "img" && route[1] != "":
		handle_session_route(state, id, handle_image_fetch, request, response)

	case:
		respond_error(response, "not_found", .Not_Found)
	}
}

@(private = "file")
handle_create_chamber :: proc(state: ^Web_State, request: ^httpd.Request, response: ^httpd.Response) {
	fields, read := read_json_object(request, response, JSON_BODY_LIMIT)
	if !read {
		return
	}

	name: Maybe(string)
	if supplied, present := fields["name"]; present {
		text, is_text := supplied.(json.String)
		if !is_text {
			respond_error(response, "invalid_payload", .Bad_Request)
			return
		}

		name = text
	}

	danake: Maybe(string)
	if supplied, present := fields["danake"]; present {
		text, is_text := supplied.(json.String)
		if !is_text {
			respond_error(response, "invalid_payload", .Bad_Request)
			return
		}

		danake = text
	}

	created, rejection := core.create_gated_chamber(state.chambers, state.gate, name, danake, context.temp_allocator)

	switch rejection {
	case .none:
		respond_json(response, Chamber_Created_Body{created.id, created.obol, chamber_url(state.config, created.id)}, .Created)

	case .invalid_name:
		respond_error(response, "invalid_name", .Unprocessable_Content)

	case .chamber_limit:
		respond_error(response, "chamber_limit", .Too_Many_Requests)

	case .invalid_danake:
		respond_error(response, "invalid_danake", .Forbidden)

	case .storage_failed:
		respond_failure(response)
	}
}

@(private = "file")
handle_join :: proc(state: ^Web_State, expected_chamber_id: Maybe(string), request: ^httpd.Request, response: ^httpd.Response) {
	fields, read := read_json_object(request, response, JSON_BODY_LIMIT)
	if !read {
		return
	}

	obol, obol_ok := fields["obol"].(json.String)
	if !obol_ok {
		respond_error(response, "invalid_payload", .Bad_Request)
		return
	}

	client, rejection := core.join_chamber(state.chambers, obol, expected_chamber_id, context.temp_allocator)

	switch rejection {
	case .none:
		issue_session_cookie(state.config, response, client, time.now())
		respond_json(response, Joined_Body{client.chamber_id, client.client_id, client.name, chamber_url(state.config, client.chamber_id)})

	case .invalid_obol:
		respond_error(response, "invalid_obol", .Forbidden)

	case .unknown_chamber:
		respond_error(response, "unknown_chamber", .Not_Found)
		response.close = true

	case .storage_failed:
		respond_failure(response)
	}
}

@(private = "file")
handle_rename :: proc(state: ^Web_State, _: core.Stored_Chamber, client: core.Client, request: ^httpd.Request, response: ^httpd.Response) {
	fields, read := read_json_object(request, response, JSON_BODY_LIMIT)
	if !read {
		return
	}

	name, name_ok := fields["name"].(json.String)
	if !name_ok {
		respond_error(response, "invalid_payload", .Bad_Request)
		return
	}

	renamed, rejection := core.rename_member(state.chambers, client, name, context.temp_allocator)

	switch rejection {
	case .none:
		issue_session_cookie(state.config, response, renamed, time.now())
		respond_json(response, Renamed_Body{renamed.client_id, renamed.name})

	case .invalid_display_name:
		respond_error(response, "invalid_display_name", .Unprocessable_Content)

	case .name_taken:
		respond_error(response, "name_taken", .Conflict)
	}
}

@(private = "file")
chamber_url :: proc(config: Web_Config, chamber_id: string) -> string {
	return fmt.tprintf("%s/c/%s", config.public_base_url, chamber_id)
}

respond_json :: proc(response: ^httpd.Response, body: any, status := httpd.Status.OK) {
	response.status = status
	httpd.set_header(response, "content-type", "application/json")

	options: json.Marshal_Options
	json.marshal_to_builder(&response.body, body, &options)
}

respond_error :: proc(response: ^httpd.Response, code: string, status: httpd.Status) {
	respond_json(response, Error_Body{code}, status)
}

PAGE_CONTENT_SECURITY_POLICY :: "default-src 'self'; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"

respond_html :: proc(response: ^httpd.Response, page: string) {
	httpd.set_header(response, "content-type", "text/html; charset=utf-8")
	httpd.set_header(response, "content-security-policy", PAGE_CONTENT_SECURITY_POLICY)
	strings.write_string(&response.body, page)
}

// A storage failure may leave the request half read, so the connection does not carry another.
respond_failure :: proc(response: ^httpd.Response) {
	response.status = .Internal_Server_Error
	response.close = true
}
