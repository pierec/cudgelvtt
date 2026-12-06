package json_text

import "core:encoding/json"
import "core:strings"
import "core:testing"
import "core:unicode/utf8"

Written_Text :: struct {
	text:    string,
	written: string,
}

quoted :: proc(text: string) -> string {
	builder := strings.builder_make(context.temp_allocator)
	write_quoted(strings.to_writer(&builder), text)

	return strings.to_string(builder)
}

expect_written :: proc(t: ^testing.T, cases: []Written_Text, loc := #caller_location) {
	for entry in cases {
		expected := strings.concatenate({`"`, entry.written, `"`}, context.temp_allocator)
		testing.expect_value(t, quoted(entry.text), expected, loc)
	}
}

@(test)
characters_outside_the_escape_set_are_written_as_their_utf8_bytes :: proc(t: ^testing.T) {
	expect_written(t, {
		{text = "", written = ""},
		{text = "plain text", written = "plain text"},
		{text = " ~", written = " ~"},
		{text = "<script>&amp;</script>", written = "<script>&amp;</script>"},
		{text = "\xc2\xa0", written = "\xc2\xa0"},
		{text = "\xc2\xad", written = "\xc2\xad"},
		{text = "\xe2\x80\xa7", written = "\xe2\x80\xa7"},
		{text = "\xe2\x80\xaa", written = "\xe2\x80\xaa"},
		{text = "\xef\xbf\xbd", written = "\xef\xbf\xbd"},
		{text = "\xf0\x9f\x8e\xb2", written = "\xf0\x9f\x8e\xb2"},
		{text = "Za\xc5\xbc\xc3\xb3\xc5\x82\xc4\x87", written = "Za\xc5\xbc\xc3\xb3\xc5\x82\xc4\x87"},
		{text = "\xd0\x91\xd0\xbe\xd1\x80", written = "\xd0\x91\xd0\xbe\xd1\x80"},
		{text = "\xe6\x97\xa5\xe6\x9c\xac", written = "\xe6\x97\xa5\xe6\x9c\xac"},
	})
}

@(test)
quotes_backslashes_and_controls_are_escaped :: proc(t: ^testing.T) {
	expect_written(t, {
		{text = `a "quoted" word`, written = `a \"quoted\" word`},
		{text = `back\slash`, written = `back\\slash`},
		{text = "\b\t\n\f\r", written = `\b\t\n\f\r`},
		{text = "\x00\x01\x07\x0b\x1b\x1f", written = `\u0000\u0001\u0007\u000b\u001b\u001f`},
		{text = "\x7f", written = `\u007f`},
		{text = "\xc2\x80", written = `\u0080`},
		{text = "\xc2\x85", written = `\u0085`},
		{text = "\xc2\x9b", written = `\u009b`},
		{text = "\xc2\x9f", written = `\u009f`},
		{text = "\xe2\x80\xa8", written = `\u2028`},
		{text = "\xe2\x80\xa9", written = `\u2029`},
	})
}

@(test)
escapes_split_runs_of_plain_text :: proc(t: ^testing.T) {
	expect_written(t, {
		{text = "\xd0\x91\n\xd0\x91", written = "\xd0\x91" + `\n` + "\xd0\x91"},
		{text = "a\xe2\x80\xa8\xf0\x9f\x8e\xb2\"", written = "a" + `\u2028` + "\xf0\x9f\x8e\xb2" + `\"`},
		{text = "\xc2\x9f\xc2\xa0", written = `\u009f` + "\xc2\xa0"},
	})
}

@(test)
bytes_that_are_not_utf8_are_written_as_replacement_characters :: proc(t: ^testing.T) {
	REPLACEMENT :: "\xef\xbf\xbd"

	expect_written(t, {
		{text = "a\xffb", written = "a" + REPLACEMENT + "b"},
		{text = "\xff\xfe", written = REPLACEMENT + REPLACEMENT},
		{text = "\x80", written = REPLACEMENT},
		{text = "\xe6\x97\xa5\xe6\x97", written = "\xe6\x97\xa5" + REPLACEMENT + REPLACEMENT},
		{text = "\xe6\x97x", written = REPLACEMENT + REPLACEMENT + "x"},
		{text = "\xf0\x9f\x8e", written = REPLACEMENT + REPLACEMENT + REPLACEMENT},
		{text = "\xc3", written = REPLACEMENT},
		{text = "\xc0\xaf", written = REPLACEMENT + REPLACEMENT},
		{text = "\xed\xa0\x80", written = REPLACEMENT + REPLACEMENT + REPLACEMENT},
		{text = "\xff\n", written = REPLACEMENT + `\n`},
	})
}

@(test)
written_strings_read_back_as_the_same_text :: proc(t: ^testing.T) {
	texts := []string {
		"line\nbreak\ttab\rreturn \"quoted\" back\\slash",
		"\x00\x01\x1f\x7f\xc2\x80\xc2\x9f\xe2\x80\xa8\xe2\x80\xa9",
		"Za\xc5\xbc\xc3\xb3\xc5\x82\xc4\x87 \xd0\x91\xd0\xbe\xd1\x80 \xe6\x97\xa5 \xf0\x9f\x8e\xb2 \xef\xbf\xbd",
		strings.repeat("long plain run \xd0\x91 ", 500, context.temp_allocator),
	}

	for text in texts {
		written := quoted(text)
		testing.expect(t, utf8.valid_string(written))

		value, err := json.parse_string(written, allocator = context.temp_allocator)
		testing.expect_value(t, err, json.Error.None)
		testing.expect_value(t, value.(json.String), text)
	}
}

@(test)
marshalled_strings_take_the_installed_writer :: proc(t: ^testing.T) {
	Note :: struct {
		text: string,
		tags: []string,
	}

	encoded, err := json.marshal(Note{"a \"b\"\n\x7f", {"x", "\xc3\xa9"}}, allocator = context.temp_allocator)

	testing.expect(t, err == nil)
	testing.expect_value(t, string(encoded), `{"text":"a \"b\"\n\u007f","tags":["x","` + "\xc3\xa9" + `"]}`)
}
