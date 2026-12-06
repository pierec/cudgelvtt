package web

import "core:strings"
import "core:testing"

@(test)
json_is_declared_in_any_case_and_with_parameters :: proc(t: ^testing.T) {
	for content_type in ([]string{"application/json", "Application/JSON", "application/json; charset=utf-8", " application/json ;charset=UTF-8"}) {
		testing.expect(t, declares_json(content_type), content_type)
	}
}

@(test)
any_other_declared_type_is_not_json :: proc(t: ^testing.T) {
	for content_type in ([]string{"", "text/plain", "text/json", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "application/json+x", "application/jsonp", ";application/json"}) {
		testing.expect(t, !declares_json(content_type), content_type)
	}
}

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
