package web

import "core:strings"
import "core:testing"

@(test)
an_object_body_parses :: proc(t: ^testing.T) {
	fields, ok := parse_json_object(`{"name": "Alice", "obol": "ABC"}`)

	testing.expect(t, ok)
	testing.expect_value(t, len(fields), 2)
}

@(test)
a_body_nested_past_the_limit_is_refused :: proc(t: ^testing.T) {
	body := strings.concatenate({`{"a":`, strings.repeat("[", 100000, context.temp_allocator)}, context.temp_allocator)

	_, ok := parse_json_object(body)

	testing.expect(t, !ok)
}

@(test)
a_body_that_is_not_one_object_is_refused :: proc(t: ^testing.T) {
	for body in ([]string{"", "[]", `"text"`, "{} {}", `{"a":`, `{"a": 1} x`}) {
		_, ok := parse_json_object(body)

		testing.expect(t, !ok)
	}
}
