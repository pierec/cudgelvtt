package web

import "core:time"

import "../core"
import "../httpd"

Session_Handler :: #type proc(state: ^Web_State, chamber_id: string, client: core.Client, request: ^httpd.Request, response: ^httpd.Response)

Session_File_Handler :: #type proc(state: ^Web_State, chamber_id: string, file: string, client: core.Client, request: ^httpd.Request, response: ^httpd.Response)

// Only the id and name a handler or page needs, never the chamber's secrets.
Resolved_Chamber :: struct {
	id:   string,
	name: string,
}

resolve_chamber :: proc(state: ^Web_State, id: string, response: ^httpd.Response) -> (chamber: Resolved_Chamber, found: bool) {
	loaded, outcome := core.find_chamber(state.chambers, id, context.temp_allocator)

	switch outcome {
	case .loaded:
		return Resolved_Chamber{id = loaded.id, name = loaded.meta.name}, true

	case .unknown:
		respond_error(response, "unknown_chamber", .Not_Found)
		response.close = true

	case .failed:
		respond_failure(response)
	}

	return {}, false
}

handle_session_route :: proc(state: ^Web_State, id: string, on_session: Session_Handler, request: ^httpd.Request, response: ^httpd.Response) {
	chamber_id, client, ok := session_member(state, id, request, response)
	if !ok {
		return
	}

	on_session(state, chamber_id, client, request, response)
}

handle_session_file_route :: proc(state: ^Web_State, id: string, file: string, on_session: Session_File_Handler, request: ^httpd.Request, response: ^httpd.Response) {
	chamber_id, client, ok := session_member(state, id, request, response)
	if !ok {
		return
	}

	on_session(state, chamber_id, file, client, request, response)
}

@(private = "file")
session_member :: proc(state: ^Web_State, id: string, request: ^httpd.Request, response: ^httpd.Response) -> (chamber_id: string, client: core.Client, ok: bool) {
	chamber, found := resolve_chamber(state, id, response)
	if !found {
		return "", {}, false
	}

	member, is_member := member_session(state.config, request, chamber.id, time.now(), context.temp_allocator)
	if !is_member {
		respond_error(response, "invalid_session", .Unauthorized)
		response.close = true
		return "", {}, false
	}

	return chamber.id, member, true
}
