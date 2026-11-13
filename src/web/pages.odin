package web

import "base:runtime"
import "core:strings"
import "core:time"

import "../core"
import "../httpd"

LANDING_PAGE :: #load("pages/landing.html", string)
JOIN_PAGE :: #load("pages/join.html", string)
BOARD_SHELL_PAGE :: #load("pages/board_shell.html", string)
LANDING_SCRIPT :: #load("../../out/client/landing.js", string)
JOIN_SCRIPT :: #load("../../out/client/join.js", string)
BOARD_ENTRY_SCRIPT :: #load("../../out/client/board.js", string)
CANVAS_SCRIPT :: #load("static/canvas.js", string)
DOM_SCRIPT :: #load("static/dom.js", string)
MODEL_SCRIPT :: #load("static/model.js", string)
RENDERER_SCRIPT :: #load("static/renderer.js", string)
SYNC_SCRIPT :: #load("static/sync.js", string)
HISTORY_SCRIPT :: #load("static/history.js", string)

PLACEHOLDER_OPEN :: "{{"
NAME_PLACEHOLDER :: "{{name}}"
ID_PLACEHOLDER :: "{{id}}"

handle_chamber_page :: proc(state: ^Web_State, id: string, request: ^httpd.Request, response: ^httpd.Response) {
	chamber, found := resolve_chamber(state, id, response)
	if !found {
		return
	}

	if id != chamber.id {
		respond_canonical_redirect(response, chamber.id)
		return
	}

	now := time.now()

	client, is_member := member_session(state.config, request, chamber.id, now, context.temp_allocator)
	if !is_member {
		respond_html(response, render_page(JOIN_PAGE, chamber, context.temp_allocator))
		return
	}

	issue_session_cookie(state.config, response, client, now)
	respond_html(response, render_page(BOARD_SHELL_PAGE, chamber, context.temp_allocator))
}

content_type_of :: proc(name: string) -> string {
	if strings.has_suffix(name, ".css") {
		return "text/css"
	}

	return "application/javascript"
}

handle_static_asset :: proc(name: string, response: ^httpd.Response) {
	content, known := static_asset(name)
	if !known {
		respond_error(response, "not_found", .Not_Found)
		return
	}

	httpd.set_header(response, "content-type", content_type_of(name))
	strings.write_string(&response.body, content)
}

static_asset :: proc(name: string) -> (content: string, known: bool) {
	switch name {
	case "join.js":
		return JOIN_SCRIPT, true

	case "landing.js":
		return LANDING_SCRIPT, true

	case "board.js":
		return BOARD_ENTRY_SCRIPT, true

	case "canvas.js":
		return CANVAS_SCRIPT, true

	case "dom.js":
		return DOM_SCRIPT, true

	case "model.js":
		return MODEL_SCRIPT, true

	case "renderer.js":
		return RENDERER_SCRIPT, true

	case "sync.js":
		return SYNC_SCRIPT, true

	case "history.js":
		return HISTORY_SCRIPT, true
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
respond_canonical_redirect :: proc(response: ^httpd.Response, chamber_id: string) {
	response.status = .Permanent_Redirect
	httpd.set_header(response, "location", strings.concatenate({"/c/", chamber_id}, context.temp_allocator))
}
