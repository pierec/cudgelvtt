package web

import "core:testing"

@(test)
standard_documents_are_strict :: proc(t: ^testing.T) {
	for body in ([]string{`{}`, `[]`, ` {"a": [1, -2.5e+3, true, false, null, "x"]} `, `{"a":{"b":[]}}`, `0`, `-0.1`, `"\"\\\/\b\f\n\r\t A"`, `"é"`, `"😀"`}) {
		testing.expectf(t, json_is_strict(body), "expected strict: %s", body)
	}
}

@(test)
lax_forms_are_refused :: proc(t: ^testing.T) {
	bodies := []string {
		``,
		`{"a":1,}`,
		`[1,]`,
		`{,"a":1}`,
		"\xef\xbb\xbf{}",
		`{"a":1} x`,
		`{"a":01}`,
		`{"a":1.}`,
		`{"a":.5}`,
		`{"a":+1}`,
		`{"a":1e999}`,
		`{"a":-1e999}`,
		`{"a":Infinity}`,
		`{"a":NaN}`,
		`{"":1}`,
		`{'a':1}`,
		`{a:1}`,
		`{"a":tru}`,
		"\x0b{}",
	}

	for body in bodies {
		testing.expectf(t, !json_is_strict(body), "expected refused: %q", body)
	}
}

@(test)
malformed_strings_are_refused :: proc(t: ^testing.T) {
	bodies := []string {
		`"A\uZZZZB"`,
		`"\u12"`,
		`"\x41"`,
		`"\'"`,
		"\"line\nbreak\"",
		"\"nul\x00\"",
		"\"bad utf8 \xc3\x28\"",
		`"\uD800"`,
		`"\uDC00"`,
		`"\uD800A"`,
		`"unterminated`,
	}

	for body in bodies {
		testing.expectf(t, !json_is_strict(body), "expected refused: %q", body)
	}
}

@(test)
a_truncating_escape_never_reaches_the_lenient_parser :: proc(t: ^testing.T) {
	_, ok := parse_json_object(`{"op_id":"1","type":"meta","patch":{"name":"A\uZZZZB"}}`)

	testing.expect(t, !ok)
}
