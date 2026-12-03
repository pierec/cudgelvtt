package web

import "base:runtime"
import "core:fmt"
import "core:strings"
import "core:time"
import "core:unicode"
import "core:unicode/utf8"

import "../core"
import "../httpd"
import "../logfmt"

// Clips and member art stay fresh in the browser for a month ([API-10e], [API-10h]).
LONG_LIVED_CACHE_CONTROL :: "private, max-age=2592000, immutable"

// A static asset and the hash of its bytes, which names its version in the ETag.
Static_Asset :: struct {
	content: string,
	version: u64,
}

LANDING_PAGE :: #load("pages/landing.html", string)
PRIVACY_DISCLOSURE :: #load("pages/privacy.html", string)
BOARD_SHELL_PAGE :: #load("pages/board_shell.html", string)

client_asset :: proc($file: string) -> Static_Asset {
	return {#load("../../../out/client/" + file, string), #load_hash("../../../out/client/" + file, "fnv64a")}
}

PLACEHOLDER_OPEN :: "{{"
NAME_PLACEHOLDER :: "{{name}}"
ID_PLACEHOLDER :: "{{id}}"
VERSION_PLACEHOLDER :: "{{version}}"
CREATION_PLACEHOLDER :: "{{creation}}"
SOURCE_PLACEHOLDER :: "{{source}}"
PRIVACY_PLACEHOLDER :: "{{privacy}}"
TITLE_PLACEHOLDER :: "{{title}}"
THRESHOLD_PLACEHOLDER :: "{{threshold}}"
LANDING_HIDDEN_PLACEHOLDER :: "{{landing_hidden}}"
JOIN_HIDDEN_PLACEHOLDER :: "{{join_hidden}}"
WORDMARK_OPEN_PLACEHOLDER :: "{{wordmark_open}}"
WORDMARK_CLOSE_PLACEHOLDER :: "{{wordmark_close}}"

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
		respond_see_other(response, strings.concatenate({"/c/", chamber.id, "/join"}, context.temp_allocator))
		return
	}

	issue_session_cookie(state.config, response, client, now)
	respond_html(response, render_page(BOARD_SHELL_PAGE, chamber, context.temp_allocator))
}

handle_chamber_join_page :: proc(state: ^Web_State, id: string, request: ^httpd.Request, response: ^httpd.Response) {
	chamber, found := resolve_chamber(state, id, response)
	if !found {
		return
	}

	if id != chamber.id {
		respond_canonical_redirect(response, chamber.id, "/join")
		return
	}

	now := time.now()

	client, is_member := member_session(state.config, request, chamber.id, now, context.temp_allocator)
	if is_member {
		issue_session_cookie(state.config, response, client, now)
		respond_see_other(response, strings.concatenate({"/c/", chamber.id}, context.temp_allocator))
		return
	}

	respond_html(response, render_page(LANDING_PAGE, chamber, context.temp_allocator, source_url = state.config.source_url))
}

handle_chamber_reveal_page :: proc(state: ^Web_State, id: string, request: ^httpd.Request, response: ^httpd.Response) {
	chamber, found := resolve_chamber(state, id, response)
	if !found {
		return
	}

	if id != chamber.id {
		respond_canonical_redirect(response, chamber.id, "/reveal")
		return
	}

	now := time.now()

	client, is_member := member_session(state.config, request, chamber.id, now, context.temp_allocator)
	if is_member {
		issue_session_cookie(state.config, response, client, now)
		respond_see_other(response, strings.concatenate({"/c/", chamber.id}, context.temp_allocator))
		return
	}

	respond_see_other(response, strings.concatenate({"/c/", chamber.id, "/join"}, context.temp_allocator))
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

handle_static_asset :: proc(name: string, request: ^httpd.Request, response: ^httpd.Response) {
	asset, known := static_asset(name)
	if !known {
		respond_error(response, "not_found", .Not_Found)
		return
	}

	clip := is_skull_clip(name)
	httpd.set_header(response, "cache-control", LONG_LIVED_CACHE_CONTROL if clip else "no-cache")

	etag := entity_tag(asset, context.temp_allocator)
	httpd.set_header(response, "etag", etag)

	if clip {
		logfmt.info("static_asset_served", {"name", name})
	}

	if if_none_match_matches(request.headers["if-none-match"], etag) {
		response.status = .Not_Modified
		return
	}

	httpd.set_header(response, "content-type", content_type_of(name))
	strings.write_string(&response.body, asset.content)
}

entity_tag :: proc(asset: Static_Asset, allocator: runtime.Allocator) -> string {
	return fmt.aprintf(`"%016x"`, asset.version, allocator = allocator)
}

// If-None-Match compares weakly (RFC 9110 13.1.2), so a W/ prefix still matches.
if_none_match_matches :: proc(header: string, etag: string) -> bool {
	rest := header

	for candidate in strings.split_iterator(&rest, ",") {
		tag := strings.trim_space(candidate)
		tag = strings.trim_prefix(tag, "W/")

		if tag == "*" || tag == etag {
			return true
		}
	}

	return false
}

is_skull_clip :: proc(name: string) -> bool {
	switch name {
	case "skull-chatter.mp3", "skull-cloth.mp3", "skull-thud.mp3", "skull-coin.mp3", "skull-tinkle.mp3":
		return true
	}

	return false
}

static_asset :: proc(name: string) -> (asset: Static_Asset, known: bool) {
	switch name {
	case "landing.js":
		return client_asset("landing.js"), true

	case "board.js":
		return client_asset("board.js"), true

	case "board.css":
		return client_asset("board.css"), true

	case "look.css":
		return client_asset("look.css"), true

	case "pirata-one.woff2":
		return client_asset("pirata-one.woff2"), true

	case "im-fell-english.woff2":
		return client_asset("im-fell-english.woff2"), true

	case "im-fell-english-italic.woff2":
		return client_asset("im-fell-english-italic.woff2"), true

	case "courier-prime.woff2":
		return client_asset("courier-prime.woff2"), true

	case "vanitas-hero.webp":
		return client_asset("vanitas-hero.webp"), true

	case "river-left-01-open-book.webp":
		return client_asset("river-left-01-open-book.webp"), true

	case "river-left-02-warning-to-children.webp":
		return client_asset("river-left-02-warning-to-children.webp"), true

	case "river-left-03-princess-labam.webp":
		return client_asset("river-left-03-princess-labam.webp"), true

	case "river-left-04-sea-monster.webp":
		return client_asset("river-left-04-sea-monster.webp"), true

	case "river-left-05-dragons-teeth.webp":
		return client_asset("river-left-05-dragons-teeth.webp"), true

	case "river-left-06-lion-man-thorns.webp":
		return client_asset("river-left-06-lion-man-thorns.webp"), true

	case "river-right-01-cauldron.webp":
		return client_asset("river-right-01-cauldron.webp"), true

	case "river-right-02-golden-bird.webp":
		return client_asset("river-right-02-golden-bird.webp"), true

	case "river-right-03-swan-maidens.webp":
		return client_asset("river-right-03-swan-maidens.webp"), true

	case "river-right-04-hasan-rejoins-wife.webp":
		return client_asset("river-right-04-hasan-rejoins-wife.webp"), true

	case "river-right-05-dark-doorway.webp":
		return client_asset("river-right-05-dark-doorway.webp"), true

	case "river-right-06-aladdin-genie.webp":
		return client_asset("river-right-06-aladdin-genie.webp"), true

	case "favicon.png":
		return client_asset("favicon.png"), true

	case "skull-chatter.mp3":
		return client_asset("skull-chatter.mp3"), true

	case "skull-cloth.mp3":
		return client_asset("skull-cloth.mp3"), true

	case "skull-thud.mp3":
		return client_asset("skull-thud.mp3"), true

	case "skull-coin.mp3":
		return client_asset("skull-coin.mp3"), true

	case "skull-tinkle.mp3":
		return client_asset("skull-tinkle.mp3"), true
	}

	return {}, false
}

render_page :: proc(template: string, chamber: core.Stored_Chamber, allocator: runtime.Allocator, creation_mode := core.Creation_Mode.free, source_url := "") -> string {
	page := strings.builder_make(allocator)
	rest := template
	is_chamber_join := chamber.id != ""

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

		case strings.has_prefix(rest, VERSION_PLACEHOLDER):
			write_html_escaped(&page, VERSION)
			rest = rest[len(VERSION_PLACEHOLDER):]

		case strings.has_prefix(rest, CREATION_PLACEHOLDER):
			write_html_escaped(&page, fmt.tprint(creation_mode))
			rest = rest[len(CREATION_PLACEHOLDER):]

		case strings.has_prefix(rest, SOURCE_PLACEHOLDER):
			write_source_link(&page, source_url)
			rest = rest[len(SOURCE_PLACEHOLDER):]

		case strings.has_prefix(rest, PRIVACY_PLACEHOLDER):
			strings.write_string(&page, PRIVACY_DISCLOSURE)
			rest = rest[len(PRIVACY_PLACEHOLDER):]

		case strings.has_prefix(rest, TITLE_PLACEHOLDER):
			if is_chamber_join {
				write_html_escaped(&page, chamber.meta.name)
			} else {
				strings.write_string(&page, "Cudgel VTT")
			}
			rest = rest[len(TITLE_PLACEHOLDER):]

		case strings.has_prefix(rest, THRESHOLD_PLACEHOLDER):
			strings.write_string(&page, "chamber-join" if is_chamber_join else "landing")
			rest = rest[len(THRESHOLD_PLACEHOLDER):]

		case strings.has_prefix(rest, LANDING_HIDDEN_PLACEHOLDER):
			strings.write_string(&page, " hidden" if is_chamber_join else "")
			rest = rest[len(LANDING_HIDDEN_PLACEHOLDER):]

		case strings.has_prefix(rest, JOIN_HIDDEN_PLACEHOLDER):
			strings.write_string(&page, "" if is_chamber_join else " hidden")
			rest = rest[len(JOIN_HIDDEN_PLACEHOLDER):]

		case strings.has_prefix(rest, WORDMARK_OPEN_PLACEHOLDER):
			if is_chamber_join {
				strings.write_string(&page, `<p class="wordmark small" data-wordmark>`)
			} else {
				strings.write_string(&page, `<h1 class="wordmark" data-wordmark>`)
			}
			rest = rest[len(WORDMARK_OPEN_PLACEHOLDER):]

		case strings.has_prefix(rest, WORDMARK_CLOSE_PLACEHOLDER):
			strings.write_string(&page, "</p>" if is_chamber_join else "</h1>")
			rest = rest[len(WORDMARK_CLOSE_PLACEHOLDER):]

		case:
			strings.write_string(&page, PLACEHOLDER_OPEN)
			rest = rest[len(PLACEHOLDER_OPEN):]
		}
	}

	strings.write_string(&page, rest)

	return strings.to_string(page)
}

// An absolute http(s) URL with a host and no whitespace or control character; empty is valid and means no link ([CONF-9]).
source_url_valid :: proc(url: string) -> bool {
	if url == "" {
		return true
	}

	rest: string
	switch {
	case strings.has_prefix(url, "http://"):
		rest = url[len("http://"):]

	case strings.has_prefix(url, "https://"):
		rest = url[len("https://"):]

	case:
		return false
	}

	if !utf8.valid_string(url) {
		return false
	}

	for character in url {
		if unicode.is_space(character) || unicode.is_control(character) {
			return false
		}
	}

	return len(rest) > 0 && !strings.contains_rune("/?#:", rune(rest[0]))
}

// The URL without its scheme, the `://` after it and one trailing `/` ([UI-87b]).
source_link_text :: proc(url: string) -> string {
	text := url[strings.index(url, "://") + len("://"):]

	return strings.trim_suffix(text, "/")
}

@(private = "file")
write_source_link :: proc(page: ^strings.Builder, url: string) {
	if url == "" {
		return
	}

	strings.write_string(page, `<footer class="version source"><a href="`)
	write_html_escaped(page, url)
	strings.write_string(page, `" target="_blank" rel="noopener noreferrer">`)
	write_html_escaped(page, source_link_text(url))
	strings.write_string(page, "</a></footer>")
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
respond_canonical_redirect :: proc(response: ^httpd.Response, chamber_id: string, suffix: string = "") {
	response.status = .Permanent_Redirect
	httpd.set_header(response, "location", strings.concatenate({"/c/", chamber_id, suffix}, context.temp_allocator))
}

@(private = "file")
respond_see_other :: proc(response: ^httpd.Response, location: string) {
	response.status = .See_Other
	httpd.set_header(response, "location", location)
}
