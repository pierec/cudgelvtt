package web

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
non_ascii_names_pass_through :: proc(t: ^testing.T) {
	page := render_page("{{name}}", chamber_named("Zoë"), context.temp_allocator)

	testing.expect(t, strings.contains(page, "Zoë"))
}

@(test)
the_join_page_asks_for_the_obol_alone :: proc(t: ^testing.T) {
	page := render_page(JOIN_PAGE, chamber_named("Keep"), context.temp_allocator)

	testing.expect(t, strings.contains(page, `action="/c/ABCDEFGH/join"`))
	testing.expect(t, strings.contains(page, `name="obol"`))
	testing.expect_value(t, strings.count(page, "<input"), 1)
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
		testing.expectf(t, len(clip) > 1 && clip[0] == 0xff && (clip[1] & 0xe0) == 0xe0, "%s is not an mp3 clip", name)
	}
}

@(test)
the_hero_art_and_favicon_are_served_images :: proc(t: ^testing.T) {
	hero, hero_known := static_asset("vanitas-hero.webp")
	favicon, favicon_known := static_asset("favicon.png")

	testing.expect(t, hero_known)
	testing.expect(t, strings.has_prefix(hero, "RIFF"))
	testing.expect_value(t, hero[8:12], "WEBP")
	testing.expect(t, favicon_known)
	testing.expect(t, strings.has_prefix(favicon, "\x89PNG"))

	look, _ := static_asset("look.css")
	testing.expect(t, strings.contains(look, "url(/static/vanitas-hero.webp)"))
}

@(test)
every_page_links_the_favicon :: proc(t: ^testing.T) {
	for page in ([]string{LANDING_PAGE, JOIN_PAGE, BOARD_SHELL_PAGE}) {
		testing.expect(t, strings.contains(page, `<link rel="icon" type="image/png" href="/static/favicon.png">`))
	}
}

@(test)
every_page_loads_the_look_stylesheet :: proc(t: ^testing.T) {
	for page in ([]string{LANDING_PAGE, JOIN_PAGE, BOARD_SHELL_PAGE}) {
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
		testing.expectf(t, strings.has_prefix(font, "wOF2"), "%s is not woff2", name)
		testing.expectf(t, strings.contains(look, strings.concatenate({"url(/static/", name, ")"}, context.temp_allocator)), "look.css does not reference %s", name)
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
