package web

import "core:fmt"
import "core:strings"
import "core:testing"

import "../core"
import "../httpd"

@(private = "file")
chamber_named :: proc(name: string) -> core.Stored_Chamber {
	return core.Stored_Chamber{id = "ABCDEFGH", meta = core.Chamber_Meta{name = name}}
}

@(test)
a_chamber_name_is_html_escaped :: proc(t: ^testing.T) {
	page := render_page("<h1>{{name}}</h1>", chamber_named(`<script>&"'`), context.temp_allocator)

	testing.expect_value(t, page, "<h1>&lt;script&gt;&amp;&quot;&#39;</h1>")
}

@(test)
a_chamber_name_cannot_expand_a_placeholder :: proc(t: ^testing.T) {
	page := render_page("{{name}} {{id}}", chamber_named("{{id}}"), context.temp_allocator)

	testing.expect_value(t, page, "{{id}} ABCDEFGH")
}

@(test)
an_unknown_placeholder_stays_verbatim :: proc(t: ^testing.T) {
	page := render_page("a {{other}} b", chamber_named("x"), context.temp_allocator)

	testing.expect_value(t, page, "a {{other}} b")
}

@(test)
a_template_escapes_text_and_keeps_markup :: proc(t: ^testing.T) {
	substitutions := []Substitution{{placeholder = "{{text}}", value = "<b>{{markup}}"}, {placeholder = "{{markup}}", value = "<b>", markup = true}}
	page := expand_template("{{text}}|{{markup}}|{{other}}|{{", substitutions, context.temp_allocator)

	testing.expect_value(t, page, "&lt;b&gt;{{markup}}|<b>|{{other}}|{{")
}

@(test)
non_ascii_names_pass_through :: proc(t: ^testing.T) {
	page := render_page("{{name}}", chamber_named("Zoë"), context.temp_allocator)

	testing.expect(t, strings.contains(page, "Zoë"))
}

@(test)
the_chamber_join_page_asks_for_the_obol_alone :: proc(t: ^testing.T) {
	page := render_page(LANDING_PAGE, chamber_named("Keep"), context.temp_allocator)
	join_form := page[strings.index(page, `id="chamber-join"`):]
	join_form = join_form[:strings.index(join_form, "</form>")]

	testing.expect(t, strings.contains(join_form, `action="/c/ABCDEFGH/join"`))
	testing.expect(t, strings.contains(join_form, `name="obol"`))
	testing.expect_value(t, strings.count(join_form, "<input"), 1)
}

@(test)
the_landing_join_form_asks_for_the_obol_alone :: proc(t: ^testing.T) {
	page := LANDING_PAGE
	join_form := page[strings.index(page, `<form id="join"`):]
	join_form = join_form[:strings.index(join_form, "</form>")]

	testing.expect(t, strings.contains(join_form, `action="/join"`))
	testing.expect(t, strings.contains(join_form, `name="obol"`))
	testing.expect_value(t, strings.count(join_form, "<input"), 1)
}

@(test)
the_board_shell_loads_its_bundle_and_stylesheet :: proc(t: ^testing.T) {
	testing.expect(t, strings.contains(BOARD_SHELL_PAGE, `<script type="module" src="/static/board.js"></script>`))
	testing.expect(t, strings.contains(BOARD_SHELL_PAGE, `<link rel="stylesheet" href="/static/board.css">`))

	for name in ([]string{"board.js", "board.css"}) {
		_, known := static_asset(name)

		testing.expectf(t, known, "%s is not a static asset", name)
	}
}

@(test)
the_board_shell_has_no_inline_script_or_style :: proc(t: ^testing.T) {
	testing.expect(t, !strings.contains(BOARD_SHELL_PAGE, "<style"))
	testing.expect(t, !strings.contains(BOARD_SHELL_PAGE, " style="))
	testing.expect_value(t, strings.count(BOARD_SHELL_PAGE, "<script"), 1)
}

@(test)
the_old_canvas_modules_are_no_longer_served :: proc(t: ^testing.T) {
	_, known := static_asset("canvas.js")

	testing.expect(t, !known)
}

@(test)
a_stylesheet_is_served_as_css_and_a_script_as_javascript :: proc(t: ^testing.T) {
	testing.expect_value(t, content_type_of("board.css"), "text/css")
	testing.expect_value(t, content_type_of("landing.js"), "application/javascript")
}

@(test)
fonts_and_images_are_served_with_their_own_content_types :: proc(t: ^testing.T) {
	testing.expect_value(t, content_type_of("look.css"), "text/css")
	testing.expect_value(t, content_type_of("pirata-one.woff2"), "font/woff2")
	testing.expect_value(t, content_type_of("hero.webp"), "image/webp")
	testing.expect_value(t, content_type_of("favicon.png"), "image/png")
}

@(test)
skull_clips_are_served_as_mpeg_audio :: proc(t: ^testing.T) {
	clips := []string{"skull-chatter.mp3", "skull-cloth.mp3", "skull-thud.mp3", "skull-coin.mp3", "skull-tinkle.mp3"}

	for name in clips {
		clip, known := static_asset(name)

		testing.expectf(t, known, "%s is not a static asset", name)
		testing.expect_value(t, content_type_of(name), "audio/mpeg")
		testing.expectf(t, len(clip.content) > 1 && clip.content[0] == 0xff && (clip.content[1] & 0xe0) == 0xe0, "%s is not an mp3 clip", name)
	}
}

@(test)
the_hero_art_and_favicon_are_served_images :: proc(t: ^testing.T) {
	hero, hero_known := static_asset("vanitas-hero.webp")
	favicon, favicon_known := static_asset("favicon.png")

	testing.expect(t, hero_known)
	testing.expect(t, strings.has_prefix(hero.content, "RIFF"))
	testing.expect_value(t, hero.content[8:12], "WEBP")
	testing.expect(t, favicon_known)
	testing.expect(t, strings.has_prefix(favicon.content, "\x89PNG"))

	look, _ := static_asset("look.css")
	testing.expect(t, strings.contains(look.content, "url(/static/vanitas-hero.webp)"))
}

@(test)
every_page_links_the_favicon :: proc(t: ^testing.T) {
	for page in ([]string{render_page(LANDING_PAGE, {}, context.temp_allocator), render_page(LANDING_PAGE, chamber_named("Keep"), context.temp_allocator), BOARD_SHELL_PAGE, ERROR_PAGE}) {
		testing.expect(t, strings.contains(page, `<link rel="icon" type="image/png" href="/static/favicon.png">`))
	}
}

@(test)
every_page_loads_the_look_stylesheet :: proc(t: ^testing.T) {
	for page in ([]string{render_page(LANDING_PAGE, {}, context.temp_allocator), render_page(LANDING_PAGE, chamber_named("Keep"), context.temp_allocator), BOARD_SHELL_PAGE, ERROR_PAGE}) {
		testing.expect(t, strings.contains(page, `<link rel="stylesheet" href="/static/look.css">`))
	}
}

@(test)
the_look_stylesheet_and_its_fonts_are_static_assets :: proc(t: ^testing.T) {
	look, known := static_asset("look.css")

	testing.expect(t, known)

	fonts := []string{"pirata-one.woff2", "im-fell-english.woff2", "im-fell-english-italic.woff2", "courier-prime.woff2"}
	for name in fonts {
		font, font_known := static_asset(name)

		testing.expectf(t, font_known, "%s is not a static asset", name)
		testing.expectf(t, strings.has_prefix(font.content, "wOF2"), "%s is not woff2", name)
		testing.expectf(t, strings.contains(look.content, strings.concatenate({"url(/static/", name, ")"}, context.temp_allocator)), "look.css does not reference %s", name)
	}
}

@(test)
every_page_forbids_scripts_and_connections_from_other_origins :: proc(t: ^testing.T) {
	response := httpd.Response{}
	defer delete(response.headers)
	defer strings.builder_destroy(&response.body)

	respond_html(&response, LANDING_PAGE)

	policy := ""
	for header in response.headers {
		if header.name == "content-security-policy" {
			policy = header.value
		}
	}

	testing.expect(t, strings.contains(policy, "default-src 'self'"))
	testing.expect(t, strings.contains(policy, "connect-src 'self'"))
	testing.expect(t, !strings.contains(policy, "unsafe-inline"))
	testing.expect(t, !strings.contains(policy, "font-src"))
	testing.expect(t, !strings.contains(policy, "style-src"))
	testing.expect(t, strings.contains(policy, "img-src 'self'"))
}

@(private = "file")
serve_static :: proc(name: string, if_none_match: string) -> httpd.Response {
	request := httpd.Request{headers = make(map[string]string, context.temp_allocator)}
	if if_none_match != "" {
		request.headers["if-none-match"] = if_none_match
	}

	response := httpd.Response{status = .OK, headers = make([dynamic]httpd.Header, context.temp_allocator)}
	handle_static_asset(name, &request, &response)

	return response
}

@(private = "file")
header_of :: proc(response: httpd.Response, name: string) -> string {
	for header in response.headers {
		if header.name == name {
			return header.value
		}
	}

	return ""
}

@(test)
a_static_asset_is_revalidated_by_its_content_tag :: proc(t: ^testing.T) {
	first := serve_static("look.css", "")
	defer strings.builder_destroy(&first.body)
	etag := header_of(first, "etag")

	testing.expect_value(t, first.status, httpd.Status.OK)
	testing.expect_value(t, header_of(first, "cache-control"), "no-cache")
	testing.expect(t, len(etag) == 18 && etag[0] == '"' && etag[17] == '"')
	testing.expect(t, strings.builder_len(first.body) > 0)

	again := serve_static("look.css", etag)
	defer strings.builder_destroy(&again.body)

	testing.expect_value(t, again.status, httpd.Status.Not_Modified)
	testing.expect_value(t, strings.builder_len(again.body), 0)
	testing.expect_value(t, header_of(again, "etag"), etag)
}

@(test)
a_skull_clip_stays_fresh_in_the_browser :: proc(t: ^testing.T) {
	first := serve_static("skull-chatter.mp3", "")
	defer strings.builder_destroy(&first.body)
	etag := header_of(first, "etag")

	testing.expect_value(t, first.status, httpd.Status.OK)
	testing.expect_value(t, header_of(first, "cache-control"), LONG_LIVED_CACHE_CONTROL)
	testing.expect(t, len(etag) == 18 && etag[0] == '"' && etag[17] == '"')

	again := serve_static("skull-chatter.mp3", etag)
	defer strings.builder_destroy(&again.body)

	testing.expect_value(t, again.status, httpd.Status.Not_Modified)
	testing.expect_value(t, header_of(again, "cache-control"), LONG_LIVED_CACHE_CONTROL)
	testing.expect_value(t, header_of(again, "etag"), etag)
}

@(test)
a_served_skull_clip_is_logged_with_its_name :: proc(t: ^testing.T) {
	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	response := serve_static("skull-chatter.mp3", "")
	context.logger = runner_logger
	defer strings.builder_destroy(&response.body)

	testing.expect(t, len(logged.lines) == 1, fmt.tprintf("%v", logged.lines))
	testing.expect_value(t, logged.lines[0], "info event=static_asset_served name=skull-chatter.mp3")
}

@(test)
assets_with_different_content_carry_different_tags :: proc(t: ^testing.T) {
	look, _ := static_asset("look.css")
	board, _ := static_asset("board.css")

	testing.expect(t, entity_tag(look, context.temp_allocator) != entity_tag(board, context.temp_allocator))
}

@(test)
a_stale_tag_gets_the_full_asset :: proc(t: ^testing.T) {
	response := serve_static("look.css", `"0000000000000000"`)
	defer strings.builder_destroy(&response.body)

	testing.expect_value(t, response.status, httpd.Status.OK)
	testing.expect(t, strings.builder_len(response.body) > 0)
}

@(test)
if_none_match_accepts_lists_weak_tags_and_any :: proc(t: ^testing.T) {
	testing.expect(t, if_none_match_matches(`"a", "b"`, `"b"`))
	testing.expect(t, if_none_match_matches(`W/"b"`, `"b"`))
	testing.expect(t, if_none_match_matches("*", `"b"`))
	testing.expect(t, !if_none_match_matches(`"a"`, `"b"`))
	testing.expect(t, !if_none_match_matches("", `"b"`))
}

@(test)
every_page_preloads_the_fonts :: proc(t: ^testing.T) {
	fonts := []string{"pirata-one.woff2", "im-fell-english.woff2", "im-fell-english-italic.woff2", "courier-prime.woff2"}

	for page in ([]string{render_page(LANDING_PAGE, {}, context.temp_allocator), render_page(LANDING_PAGE, chamber_named("Keep"), context.temp_allocator), BOARD_SHELL_PAGE}) {
		for name in fonts {
			preload := strings.concatenate({`<link rel="preload" as="font" type="font/woff2" crossorigin href="/static/`, name, `">`}, context.temp_allocator)
			testing.expectf(t, strings.contains(page, preload), "a page does not preload %s", name)
		}
	}
}

@(test)
the_version_placeholder_names_the_build :: proc(t: ^testing.T) {
	page := render_page("{{version}}", chamber_named("x"), context.temp_allocator)

	testing.expect_value(t, page, VERSION)
}

@(test)
the_threshold_pages_close_with_the_version :: proc(t: ^testing.T) {
	footer := strings.concatenate({`<footer class="version">cudgelvtt `, VERSION, `</footer>`}, context.temp_allocator)

	for page in ([]string{render_page(LANDING_PAGE, {}, context.temp_allocator), render_page(LANDING_PAGE, chamber_named("Keep"), context.temp_allocator), render_error_page(NOT_FOUND_WORDING, context.temp_allocator), render_error_page(FAILURE_WORDING, context.temp_allocator)}) {
		testing.expect(t, strings.contains(page, footer))
	}
}

@(test)
the_landing_page_names_the_creation_mode :: proc(t: ^testing.T) {
	free := render_page(LANDING_PAGE, {}, context.temp_allocator)
	gated := render_page(LANDING_PAGE, {}, context.temp_allocator, .danake)

	testing.expect(t, strings.contains(free, `data-creation="free"`))
	testing.expect(t, strings.contains(gated, `data-creation="danake"`))
}

@(test)
the_source_url_is_empty_or_an_absolute_http_url_with_a_host :: proc(t: ^testing.T) {
	for url in ([]string{"", "http://a", "https://github.com/pierec/cudgelvtt", "https://host:8080/x?y#z", "https://h/"}) {
		testing.expectf(t, source_url_valid(url), "%q is refused", url)
	}

	for url in ([]string{"github.com", "ftp://host", "HTTP://host", "https://", "https:///x", "https://?q", "https://#f", "https://:80", "https://a b", "https://a\tb", "https://a\nb", "https://a\x7fb", " https://a", "https://a\u0085b", "https://a\u00a0b", "https://a\u2028b", "https://a\u3000b", "https://a\x80b", "https://a\xffb"}) {
		testing.expectf(t, !source_url_valid(url), "%q is accepted", url)
	}
}

@(test)
the_source_link_text_drops_the_scheme_and_one_trailing_slash :: proc(t: ^testing.T) {
	testing.expect_value(t, source_link_text("https://github.com/pierec/cudgelvtt"), "github.com/pierec/cudgelvtt")
	testing.expect_value(t, source_link_text("http://example.org/"), "example.org")
	testing.expect_value(t, source_link_text("https://example.org//"), "example.org/")
}

@(test)
the_landing_page_links_the_source_escaped :: proc(t: ^testing.T) {
	page := render_page("{{source}}", {}, context.temp_allocator, source_url = `https://h/?a=1&b="2"`)

	testing.expect(t, strings.contains(page, `href="https://h/?a=1&amp;b=&quot;2&quot;"`))
	testing.expect(t, strings.contains(page, `>h/?a=1&amp;b=&quot;2&quot;</a>`))
	testing.expect(t, strings.contains(page, `target="_blank" rel="noopener noreferrer"`))
}

@(test)
an_empty_source_url_renders_no_link :: proc(t: ^testing.T) {
	testing.expect_value(t, render_page("a{{source}}b", {}, context.temp_allocator), "ab")
}

@(test)
only_the_threshold_pages_hold_the_source_link :: proc(t: ^testing.T) {
	for page in ([]string{render_page(LANDING_PAGE, {}, context.temp_allocator, source_url = "https://example.org/src"), render_page(LANDING_PAGE, chamber_named("Keep"), context.temp_allocator, source_url = "https://example.org/src")}) {
		testing.expect(t, strings.contains(page, `href="https://example.org/src"`))
	}

	testing.expect(t, !strings.contains(BOARD_SHELL_PAGE, SOURCE_PLACEHOLDER))
}
