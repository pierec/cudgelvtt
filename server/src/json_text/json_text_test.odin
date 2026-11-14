package json_text

import "core:encoding/json"
import "core:io"
import "core:strings"
import "core:testing"

stock_quoted :: proc(text: string) -> string {
	builder := strings.builder_make(context.temp_allocator)
	io.write_quoted_string(strings.to_writer(&builder), text, '"', nil, true)

	return strings.to_string(builder)
}

fast_quoted :: proc(text: string) -> string {
	builder := strings.builder_make(context.temp_allocator)
	write_quoted(strings.to_writer(&builder), text)

	return strings.to_string(builder)
}

@(test)
strings_are_written_as_the_stock_marshaller_writes_them :: proc(t: ^testing.T) {
	texts := []string {
		"",
		"plain text",
		`a "quoted" word and a back\slash`,
		"line\nbreak\ttab\rreturn",
		"bell\a escape\e null\x00 unit\x1f delete\x7f",
		"Zoë naïve ¡hola! soft­hyphen",
		"dzień dobry, 日本語, emoji 🎲",
		"broken \xff\xfe utf-8 \xc3",
		"<script>&amp;</script>",
		`\`,
		`"`,
		strings.repeat("long plain run ", 500, context.temp_allocator),
	}

	for text in texts {
		testing.expect_value(t, fast_quoted(text), stock_quoted(text))
	}
}

@(test)
marshalled_strings_take_the_installed_writer :: proc(t: ^testing.T) {
	Note :: struct {
		text: string,
		tags: []string,
	}

	encoded, err := json.marshal(Note{"a \"b\"\n", {"x", "é"}}, allocator = context.temp_allocator)

	testing.expect(t, err == nil)
	testing.expect_value(t, string(encoded), `{"text":"a \"b\"\n","tags":["x","é"]}`)
}
