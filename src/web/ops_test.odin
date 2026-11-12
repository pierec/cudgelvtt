package web

import "core:encoding/json"
import "core:slice"
import "core:strings"
import "core:testing"
import "core:time"

import "../core"

parsed_op :: proc(t: ^testing.T, body: string) -> (core.Op, Op_Parse_Failure) {
	fields, ok := parse_json_object(body)
	testing.expect(t, ok)

	return parse_op(fields)
}

marshalled_op :: proc(op: core.Op) -> string {
	encoded, _ := json.marshal(op_wire(op), {use_enum_names = true}, context.temp_allocator)

	return string(encoded)
}

@(test)
an_add_without_z_asks_the_core_to_assign_one :: proc(t: ^testing.T) {
	op, failure := parsed_op(t, `{"op_id":"o","type":"add","object":{"id":"a","kind":"note","x":1,"y":2.5,"w":30,"h":40,"props":{"text":"t","color":"red","size":12}}}`)

	testing.expect_value(t, failure, Op_Parse_Failure.none)
	testing.expect(t, op.assign_z)
	testing.expect_value(t, op.object.?.y, 2.5)
	testing.expect_value(t, op.object.?.props.(core.Note_Props).size, 12)
}

@(test)
an_unknown_kind_is_reported_apart_from_malformed_payloads :: proc(t: ^testing.T) {
	_, failure := parsed_op(t, `{"op_id":"o","type":"add","object":{"id":"a","kind":"statue","x":1,"y":2,"w":30,"h":40,"props":{"text":"t","color":"red","size":12}}}`)

	testing.expect_value(t, failure, Op_Parse_Failure.unknown_kind)
}

@(test)
malformed_ops_are_invalid_payloads :: proc(t: ^testing.T) {
	bodies := []string {
		`{"op_id":"o","type":"update","id":"a","patch":{"props":{"text":"new"}}}`,
		`{"op_id":"o","type":"update","id":"a","patch":{"x":"1"}}`,
		`{"op_id":"o","type":"update","id":"a","patch":{"bogus":1}}`,
		`{"op_id":"o","type":"delete","id":"a","extra":1}`,
		`{"op_id":"o","type":"explode"}`,
		`{"type":"clear"}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"room","x":1,"y":2,"w":30,"h":40,"props":{"shape":"pentagon","label":"","color":"red"}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"line","x":0,"y":0,"w":0,"h":0,"props":{"width":2,"route":"manual","color":"#000000","label":"","points":[{"dx":0,"dy":0},{"dx":1,"dy":1}]}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"line","x":0,"y":0,"w":0,"h":0,"props":{"width":2,"route":"straight","color":"#000000","label":"","points":[{"dx":0,"dy":0},{"object":"b","side":"N"}]}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"feature","x":0,"y":0,"w":10,"h":10,"props":{"label":"","color":"#000000","points":[]}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"note","x":1,"y":2,"w":30,"props":{"text":"t","color":"red","size":12}}}`,
	}

	for body in bodies {
		_, failure := parsed_op(t, body)
		testing.expectf(t, failure == .invalid_payload, "%s parsed as %v", body, failure)
	}
}

@(test)
outline_points_are_told_apart_from_no_points :: proc(t: ^testing.T) {
	absent, _ := parsed_op(t, `{"op_id":"o","type":"update","id":"a","patch":{"props":{"shape":"rect","label":"","color":"#000000"}}}`)
	empty, _ := parsed_op(t, `{"op_id":"o","type":"update","id":"a","patch":{"props":{"shape":"rect","label":"","color":"#000000","points":[]}}}`)

	_, absent_carried := absent.patch.?.props.(core.Outline_Props).points.?
	empty_points, empty_carried := empty.patch.?.props.(core.Outline_Props).points.?

	testing.expect(t, !absent_carried)
	testing.expect(t, empty_carried)
	testing.expect_value(t, len(empty_points), 0)
	testing.expect(t, strings.contains(marshalled_op(empty), `"points":[]`))
	testing.expect(t, !strings.contains(marshalled_op(absent), `"points"`))
}

@(test)
a_patch_naming_id_or_kind_is_left_to_the_core :: proc(t: ^testing.T) {
	op, failure := parsed_op(t, `{"op_id":"o","type":"update","id":"a","patch":{"kind":"shape"}}`)

	testing.expect_value(t, failure, Op_Parse_Failure.none)
	testing.expect_value(t, op.patch.?.named_immutable, bit_set[core.Immutable_Field]{.kind})
}

@(test)
each_op_marshals_as_its_own_envelope :: proc(t: ^testing.T) {
	cases := [][2]string {
		{`{"op_id":"o","type":"update","id":"a","patch":{"x":9}}`, "id op_id patch type"},
		{`{"op_id":"o","type":"delete","id":"a"}`, "id op_id type"},
		{`{"op_id":"o","type":"clear"}`, "op_id type"},
		{`{"op_id":"o","type":"meta","patch":{"name":"Hall"}}`, "op_id patch type"},
		{`{"op_id":"o","type":"add","object":{"id":"a","kind":"room","x":0,"y":0,"w":40,"h":20,"props":{"shape":"rect","label":"","color":"red"}}}`, "object op_id type"},
	}

	for entry in cases {
		op, _ := parsed_op(t, entry[0])
		testing.expect_value(t, marshalled_keys(op, nil), entry[1])
	}

	update, _ := parsed_op(t, cases[0][0])
	testing.expect_value(t, marshalled_keys(update, "patch"), "x")

	add, _ := parsed_op(t, cases[4][0])
	(&add.object.?).z = 3
	testing.expect_value(t, marshalled_keys(add, "object"), "h id kind parent props rot w x y z")
	testing.expect(t, strings.contains(marshalled_op(add), `"props":{"shape":"rect","label":"","color":"red"}`))
}

marshalled_keys :: proc(op: core.Op, nested: Maybe(string)) -> string {
	value, _ := json.parse_string(marshalled_op(op), allocator = context.temp_allocator)
	fields := value.(json.Object)

	if name, is_nested := nested.?; is_nested {
		fields = fields[name].(json.Object)
	}

	keys := make([dynamic]string, context.temp_allocator)
	for key in fields {
		append(&keys, key)
	}
	slice.sort(keys[:])

	return strings.join(keys[:], " ", context.temp_allocator)
}

@(test)
every_op_type_may_carry_an_age :: proc(t: ^testing.T) {
	bodies := []string {
		`{"op_id":"o","type":"update","id":"a","patch":{"x":9},"age_ms":5}`,
		`{"op_id":"o","type":"delete","id":"a","age_ms":5}`,
		`{"op_id":"o","type":"clear","age_ms":5}`,
		`{"op_id":"o","type":"meta","patch":{"name":"Hall"},"age_ms":5}`,
	}

	for body in bodies {
		fields, _ := parse_json_object(body)
		_, failure := parse_op(fields)
		age, ok := parse_op_age(fields)

		testing.expect_value(t, failure, Op_Parse_Failure.none)
		testing.expect(t, ok)
		testing.expect_value(t, age, 5 * time.Millisecond)
	}
}

@(test)
an_age_is_a_non_negative_integer_of_milliseconds :: proc(t: ^testing.T) {
	Case :: struct {
		body: string,
		age:  time.Duration,
		ok:   bool,
	}

	cases := []Case {
		{`{"op_id":"o","type":"clear"}`, 0, true},
		{`{"op_id":"o","type":"clear","age_ms":0}`, 0, true},
		{`{"op_id":"o","type":"clear","age_ms":60000}`, 60 * time.Second, true},
		{`{"op_id":"o","type":"clear","age_ms":1e300}`, 60001 * time.Millisecond, true},
		{`{"op_id":"o","type":"clear","age_ms":-1}`, 0, false},
		{`{"op_id":"o","type":"clear","age_ms":1.5}`, 0, false},
		{`{"op_id":"o","type":"clear","age_ms":"5"}`, 0, false},
	}

	for c in cases {
		fields, _ := parse_json_object(c.body)
		age, ok := parse_op_age(fields)

		testing.expect_value(t, ok, c.ok)
		testing.expect_value(t, age, c.age)
	}
}

@(test)
an_op_id_longer_than_64_bytes_is_malformed :: proc(t: ^testing.T) {
	_, failure := parsed_op(t, strings.concatenate({`{"op_id":"`, strings.repeat("o", 65, context.temp_allocator), `","type":"clear"}`}, context.temp_allocator))

	testing.expect_value(t, failure, Op_Parse_Failure.invalid_payload)
}
