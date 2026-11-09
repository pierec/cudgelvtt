package web

import "core:strings"
import "core:testing"

import "../core"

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
the_join_page_posts_to_its_chamber :: proc(t: ^testing.T) {
	page := render_page(JOIN_PAGE, chamber_named("Keep"), context.temp_allocator)

	testing.expect(t, strings.contains(page, `action="/c/ABCDEFGH/join"`))
}
