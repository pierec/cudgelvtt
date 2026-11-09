package web

import "base:runtime"
import "core:strings"
import "core:time"

import http "deps:odin-http"

import "../core"

LANDING_PAGE :: #load("pages/landing.html", string)
JOIN_PAGE :: #load("pages/join.html", string)
BOARD_SHELL_PAGE :: #load("pages/board_shell.html", string)
LANDING_SCRIPT :: #load("static/landing.js", string)
JOIN_SCRIPT :: #load("static/join.js", string)
CANVAS_SCRIPT :: #load("static/canvas.js", string)

PLACEHOLDER_OPEN :: "{{"
NAME_PLACEHOLDER :: "{{name}}"
ID_PLACEHOLDER :: "{{id}}"

handle_landing_page :: proc(_: ^http.Request, response: ^http.Response) {
	http.respond_html(response, LANDING_PAGE)
}

handle_chamber_page :: proc(handler: ^http.Handler, request: ^http.Request, response: ^http.Response) {
	state := (^Web_State)(handler.user_data)

	chamber, found := resolve_chamber(state, request, response)
	if !found {
		return
	}

	if request.url_params[0] != chamber.id {
		respond_canonical_redirect(response, chamber.id)
		return
	}

	now := time.now()

	client, is_member := member_session(state.config, request, chamber.id, now, context.temp_allocator)
	if !is_member {
		http.respond_html(response, render_page(JOIN_PAGE, chamber, context.temp_allocator))
		return
	}

	append(&response.cookies, session_cookie(state.config, client, now, context.temp_allocator))
	http.respond_html(response, render_page(BOARD_SHELL_PAGE, chamber, context.temp_allocator))
}

handle_static_asset :: proc(request: ^http.Request, response: ^http.Response) {
	content, known := static_asset(request.url_params[0])
	if !known {
		respond_error(response, "not_found", .Not_Found)
		return
	}

	http.headers_set_content_type(&response.headers, http.Mime_Type.Js)
	http.body_set(response, content)
	http.respond(response, http.Status.OK)
}

static_asset :: proc(name: string) -> (content: string, known: bool) {
	switch name {
	case "join.js":
		return JOIN_SCRIPT, true

	case "landing.js":
		return LANDING_SCRIPT, true

	case "canvas.js":
		return CANVAS_SCRIPT, true
	}

	return "", false
}

render_page :: proc(template: string, chamber: core.Stored_Chamber, allocator: runtime.Allocator) -> string {
	page := strings.builder_make(allocator)
	rest := template

	for {
		start := strings.index(rest, PLACEHOLDER_OPEN)
		if start < 0 {
			break
		}

		strings.write_string(&page, rest[:start])
		rest = rest[start:]

		switch {
		case strings.has_prefix(rest, NAME_PLACEHOLDER):
			write_html_escaped(&page, chamber.meta.name)
			rest = rest[len(NAME_PLACEHOLDER):]

		case strings.has_prefix(rest, ID_PLACEHOLDER):
			write_html_escaped(&page, chamber.id)
			rest = rest[len(ID_PLACEHOLDER):]

		case:
			strings.write_string(&page, PLACEHOLDER_OPEN)
			rest = rest[len(PLACEHOLDER_OPEN):]
		}
	}

	strings.write_string(&page, rest)

	return strings.to_string(page)
}

@(private = "file")
write_html_escaped :: proc(page: ^strings.Builder, text: string) {
	for index in 0 ..< len(text) {
		switch text[index] {
		case '&':
			strings.write_string(page, "&amp;")

		case '<':
			strings.write_string(page, "&lt;")

		case '>':
			strings.write_string(page, "&gt;")

		case '"':
			strings.write_string(page, "&quot;")

		case '\'':
			strings.write_string(page, "&#39;")

		case:
			strings.write_byte(page, text[index])
		}
	}
}

@(private = "file")
respond_canonical_redirect :: proc(response: ^http.Response, chamber_id: string) {
	http.headers_set_unsafe(&response.headers, "location", strings.concatenate({"/c/", chamber_id}, context.temp_allocator))
	http.respond(response, http.Status.Permanent_Redirect)
}
