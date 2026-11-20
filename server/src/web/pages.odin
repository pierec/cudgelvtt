package web

import "base:runtime"
import "core:strings"
import "core:time"

import "../core"
import "../httpd"

LANDING_PAGE :: #load("pages/landing.html", string)
JOIN_PAGE :: #load("pages/join.html", string)
BOARD_SHELL_PAGE :: #load("pages/board_shell.html", string)
LANDING_SCRIPT :: #load("../../../out/client/landing.js", string)
JOIN_SCRIPT :: #load("../../../out/client/join.js", string)
BOARD_SCRIPT :: #load("../../../out/client/board.js", string)
BOARD_STYLESHEET :: #load("../../../out/client/board.css", string)
LOOK_STYLESHEET :: #load("../../../out/client/look.css", string)
PIRATA_ONE_FONT :: #load("../../../out/client/pirata-one.woff2", string)
IM_FELL_ENGLISH_FONT :: #load("../../../out/client/im-fell-english.woff2", string)
IM_FELL_ENGLISH_ITALIC_FONT :: #load("../../../out/client/im-fell-english-italic.woff2", string)
COURIER_PRIME_FONT :: #load("../../../out/client/courier-prime.woff2", string)
VANITAS_HERO_IMAGE :: #load("../../../out/client/vanitas-hero.webp", string)
FAVICON_IMAGE :: #load("../../../out/client/favicon.png", string)
SKULL_CHATTER_AUDIO :: #load("../../../out/client/skull-chatter.mp3", string)
SKULL_CLOTH_AUDIO :: #load("../../../out/client/skull-cloth.mp3", string)
SKULL_THUD_AUDIO :: #load("../../../out/client/skull-thud.mp3", string)
SKULL_COIN_AUDIO :: #load("../../../out/client/skull-coin.mp3", string)
SKULL_TINKLE_AUDIO :: #load("../../../out/client/skull-tinkle.mp3", string)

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
	switch {
	case strings.has_suffix(name, ".css"):
		return "text/css"

	case strings.has_suffix(name, ".woff2"):
		return "font/woff2"

	case strings.has_suffix(name, ".webp"):
		return "image/webp"

	case strings.has_suffix(name, ".png"):
		return "image/png"

	case strings.has_suffix(name, ".mp3"):
		return "audio/mpeg"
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
		return BOARD_SCRIPT, true

	case "board.css":
		return BOARD_STYLESHEET, true

	case "look.css":
		return LOOK_STYLESHEET, true

	case "pirata-one.woff2":
		return PIRATA_ONE_FONT, true

	case "im-fell-english.woff2":
		return IM_FELL_ENGLISH_FONT, true

	case "im-fell-english-italic.woff2":
		return IM_FELL_ENGLISH_ITALIC_FONT, true

	case "courier-prime.woff2":
		return COURIER_PRIME_FONT, true

	case "vanitas-hero.webp":
		return VANITAS_HERO_IMAGE, true

	case "favicon.png":
		return FAVICON_IMAGE, true

	case "skull-chatter.mp3":
		return SKULL_CHATTER_AUDIO, true

	case "skull-cloth.mp3":
		return SKULL_CLOTH_AUDIO, true

	case "skull-thud.mp3":
		return SKULL_THUD_AUDIO, true

	case "skull-coin.mp3":
		return SKULL_COIN_AUDIO, true

	case "skull-tinkle.mp3":
		return SKULL_TINKLE_AUDIO, true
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
