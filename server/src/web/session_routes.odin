package web

import "core:time"

import "../core"
import "../httpd"

Session_Handler :: #type proc(state: ^Web_State, chamber: core.Stored_Chamber, client: core.Client, request: ^httpd.Request, response: ^httpd.Response)

resolve_chamber :: proc(state: ^Web_State, id: string, response: ^httpd.Response) -> (chamber: core.Stored_Chamber, found: bool) {
	loaded, outcome := core.find_chamber(state.chambers, id, context.temp_allocator)

	switch outcome {
	case .loaded:
		return loaded, true

	case .unknown:
		respond_error(response, "unknown_chamber", .Not_Found)
		response.close = true

	case .failed:
		respond_failure(response)
	}

	return {}, false
}

handle_session_route :: proc(state: ^Web_State, id: string, on_session: Session_Handler, request: ^httpd.Request, response: ^httpd.Response) {
	chamber, found := resolve_chamber(state, id, response)
	if !found {
		return
	}

	client, is_member := member_session(state.config, request, chamber.id, time.now(), context.temp_allocator)
	if !is_member {
		respond_error(response, "invalid_session", .Unauthorized)
		response.close = true
		return
	}

	on_session(state, chamber, client, request, response)
}
