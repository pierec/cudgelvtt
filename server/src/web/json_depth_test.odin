package web

import "core:strings"
import "core:testing"

repeated :: proc(pattern: string, count: int) -> string {
	return strings.repeat(pattern, count, context.temp_allocator)
}

@(test)
nesting_up_to_the_limit_is_accepted :: proc(t: ^testing.T) {
	testing.expect(t, json_within_depth(`{"name":"Keep"}`))
	testing.expect(t, json_within_depth(repeated("[", 3), 3))
	testing.expect(t, json_within_depth(repeated(`{"a":`, 3), 3))
}

@(test)
nesting_over_the_limit_is_refused :: proc(t: ^testing.T) {
	testing.expect(t, !json_within_depth(repeated("[", 4), 3))
	testing.expect(t, !json_within_depth(repeated(`{"a":`, 4), 3))
	testing.expect(t, !json_within_depth(repeated("[", MAX_JSON_DEPTH + 1)))
	testing.expect(t, !json_within_depth(`[{[{`, 3))
}

@(test)
closed_siblings_do_not_add_depth :: proc(t: ^testing.T) {
	testing.expect(t, json_within_depth(repeated("[],", 100), 1))
	testing.expect(t, json_within_depth(`[[1],[2],{"a":[3]}]`, 3))
}

@(test)
brackets_inside_strings_are_ignored :: proc(t: ^testing.T) {
	inside := strings.concatenate({`{"name":"`, repeated("[{", 100), `"}`}, context.temp_allocator)

	testing.expect(t, json_within_depth(inside, 1))
}

@(test)
escaped_quotes_do_not_end_a_string :: proc(t: ^testing.T) {
	testing.expect(t, json_within_depth(`["\"[[[["]`, 1))
	testing.expect(t, json_within_depth(`["\\\"[[[["]`, 1))
}

@(test)
an_escaped_backslash_ends_before_the_closing_quote :: proc(t: ^testing.T) {
	testing.expect(t, !json_within_depth(`["\\"[[[[`, 3))
}

@(test)
surplus_closers_do_not_buy_extra_depth :: proc(t: ^testing.T) {
	testing.expect(t, !json_within_depth(`]]]]]][[[[`, 3))
}

@(test)
a_newline_inside_a_string_cannot_hide_nesting :: proc(t: ^testing.T) {
	in_array := strings.concatenate({"[\"a\n,", repeated("[", 20000)}, context.temp_allocator)
	in_object := strings.concatenate({"{\"a\":\"b\n,\"c\":", repeated("[", 20000)}, context.temp_allocator)

	testing.expect(t, !json_within_depth(in_array))
	testing.expect(t, !json_within_depth(in_object))
}

@(test)
token_errors_are_refused_at_any_depth :: proc(t: ^testing.T) {
	testing.expect(t, !json_within_depth("[\"a\n\"]"))
	testing.expect(t, !json_within_depth(`["\q"]`))
	testing.expect(t, !json_within_depth(`["unterminated`))
	testing.expect(t, !json_within_depth(`[1, @]`))
	testing.expect(t, !json_within_depth(`/* comment */ []`))
}

@(test)
a_nul_byte_does_not_end_the_body_early :: proc(t: ^testing.T) {
	testing.expect(t, !json_within_depth("{}\x00"))
	testing.expect(t, !json_within_depth(strings.concatenate({"[\x00", repeated("[", 20000)}, context.temp_allocator)))
}

@(test)
an_empty_body_has_no_depth :: proc(t: ^testing.T) {
	testing.expect(t, json_within_depth(""))
}

@(test)
the_deepest_batch_op_is_within_the_limit :: proc(t: ^testing.T) {
	body := `{"op_id":"b","type":"batch","ops":[{"type":"add","object":{"id":"r","kind":"room","x":0,"y":0,"w":1,"h":1,"props":{"shape":"poly","label":"","color":"#000000","points":[{"x":0,"y":0}],"label_at":{"dx":0,"dy":0}}}}]}`

	testing.expect(t, json_within_depth(body))
	testing.expect(t, json_within_depth(body, BATCHED_OP_DEPTH))
	testing.expect(t, !json_within_depth(body, BATCHED_OP_DEPTH - 1))
}
