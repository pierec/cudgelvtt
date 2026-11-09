package web

import "core:time"

import http "deps:odin-http"

import "../core"

Session_Handler :: #type proc(state: ^Web_State, chamber: core.Stored_Chamber, client: core.Client, request: ^http.Request, response: ^http.Response)

@(private = "file")
Session_Route :: struct {
	state:      ^Web_State,
	on_session: Session_Handler,
}

session_only :: proc(state: ^Web_State, on_session: Session_Handler) -> http.Handler {
	return http.Handler{user_data = new_clone(Session_Route{state, on_session}), handle = handle_session_route}
}

resolve_chamber :: proc(state: ^Web_State, request: ^http.Request, response: ^http.Response) -> (chamber: core.Stored_Chamber, found: bool) {
	loaded, outcome := core.find_chamber(state.chambers, request.url_params[0], context.temp_allocator)

	switch outcome {
	case .loaded:
		return loaded, true

	case .unknown:
		http.headers_set_close(&response.headers)
		respond_error(response, "unknown_chamber", .Not_Found)

	case .failed:
		http.headers_set_close(&response.headers)
		http.respond(response, http.Status.Internal_Server_Error)
	}

	return {}, false
}

respond_not_implemented :: proc(_: ^Web_State, _: core.Stored_Chamber, _: core.Client, _: ^http.Request, response: ^http.Response) {
	http.headers_set_close(&response.headers)
	http.respond(response, http.Status.Not_Implemented)
}

@(private = "file")
handle_session_route :: proc(handler: ^http.Handler, request: ^http.Request, response: ^http.Response) {
	route := (^Session_Route)(handler.user_data)

	chamber, found := resolve_chamber(route.state, request, response)
	if !found {
		return
	}

	client, is_member := member_session(route.state.config, request, chamber.id, time.now(), context.temp_allocator)
	if !is_member {
		http.headers_set_close(&response.headers)
		respond_error(response, "invalid_session", .Unauthorized)
		return
	}

	route.on_session(route.state, chamber, client, request, response)
}
