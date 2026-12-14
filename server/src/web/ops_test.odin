package web

import "core:encoding/json"
import "core:fmt"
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
	op, failure := parsed_op(t, `{"op_id":"o","type":"add","object":{"id":"a","kind":"note","x":1,"y":2.5,"w":30,"h":40,"props":{"text":"t","color":"red","size":12,"wrap":true}}}`)

	testing.expect_value(t, failure, Op_Parse_Failure.none)
	testing.expect(t, op.assign_z)
	testing.expect_value(t, op.object.?.y, 2.5)
	testing.expect_value(t, op.object.?.props.(core.Note_Props).size, 12)
	testing.expect(t, op.object.?.props.(core.Note_Props).wrap)
}

@(test)
an_unknown_kind_is_reported_apart_from_malformed_payloads :: proc(t: ^testing.T) {
	_, failure := parsed_op(t, `{"op_id":"o","type":"add","object":{"id":"a","kind":"statue","x":1,"y":2,"w":30,"h":40,"props":{"text":"t","color":"red","size":12,"wrap":true}}}`)

	testing.expect_value(t, failure, Op_Parse_Failure.unknown_kind)
}

@(test)
the_withdrawn_shape_kind_is_unknown :: proc(t: ^testing.T) {
	_, failure := parsed_op(t, `{"op_id":"o","type":"add","object":{"id":"a","kind":"shape","x":1,"y":2,"w":30,"h":40,"props":{"shape":"rect","label":"","color":"#000000"}}}`)

	testing.expect_value(t, failure, Op_Parse_Failure.unknown_kind)
}

@(test)
a_poi_carries_its_shape :: proc(t: ^testing.T) {
	op, failure := parsed_op(t, `{"op_id":"o","type":"add","object":{"id":"a","kind":"poi","x":1,"y":2,"w":0,"h":0,"props":{"shape":"point","label":"Statue","color":"#000000"}}}`)

	testing.expect_value(t, failure, Op_Parse_Failure.none)
	testing.expect_value(t, op.object.?.props.(core.Poi_Props).shape, core.Poi_Shape.point)
	testing.expect_value(t, op.object.?.props.(core.Poi_Props).icon, nil)

	ellipse, ellipse_failure := parsed_op(t, `{"op_id":"e","type":"add","object":{"id":"e","kind":"poi","x":1,"y":2,"w":20,"h":10,"props":{"shape":"ellipse","label":"Pool","color":"#000000"}}}`)

	testing.expect_value(t, ellipse_failure, Op_Parse_Failure.none)
	testing.expect_value(t, ellipse.object.?.props.(core.Poi_Props).shape, core.Poi_Shape.ellipse)
	testing.expect(t, strings.contains(marshalled_op(ellipse), `"shape":"ellipse"`))
}

@(test)
a_poi_carries_its_icon :: proc(t: ^testing.T) {
	op, failure := parsed_op(t, `{"op_id":"o","type":"add","object":{"id":"a","kind":"poi","x":1,"y":2,"w":0,"h":0,"props":{"shape":"point","label":"","color":"#000000","icon":"star"}}}`)

	testing.expect_value(t, failure, Op_Parse_Failure.none)
	testing.expect_value(t, op.object.?.props.(core.Poi_Props).icon, core.Poi_Icon.star)
	testing.expect(t, strings.contains(marshalled_op(op), `"icon":"star"`))
}

@(test)
a_poi_without_an_icon_sends_none :: proc(t: ^testing.T) {
	op, _ := parsed_op(t, `{"op_id":"o","type":"add","object":{"id":"a","kind":"poi","x":1,"y":2,"w":10,"h":10,"props":{"shape":"rect","label":"","color":"#000000"}}}`)

	testing.expect(t, !strings.contains(marshalled_op(op), `"icon"`))
}

@(test)
malformed_ops_are_invalid_payloads :: proc(t: ^testing.T) {
	bodies := []string {
		`{"op_id":"o","type":"update","id":"a","kind":"note","patch":{"props":{"text":"new"}}}`,
		`{"op_id":"o","type":"update","id":"a","kind":"note","patch":{"x":"1"}}`,
		`{"op_id":"o","type":"update","id":"a","kind":"note","patch":{"bogus":1}}`,
		`{"op_id":"o","type":"update","id":"a","patch":{"x":1}}`,
		`{"op_id":"o","type":"update","id":"a","kind":3,"patch":{"x":1}}`,
		`{"op_id":"o","type":"update","id":"a","kind":"note","patch":{"props":{"shape":"rect","label":"","color":"#000000"}}}`,
		`{"op_id":"o","type":"update","id":"a","kind":"room","patch":{"props":{"shape":"point","label":"","color":"#000000"}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"room","x":0,"y":0,"w":10,"h":10,"props":{"shape":"point","label":"","color":"#000000"}}}`,
		`{"op_id":"o","type":"delete","id":"a","extra":1}`,
		`{"op_id":"o","type":"explode"}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"room","x":1,"y":2,"w":30,"h":40,"props":{"shape":"pentagon","label":"","color":"red"}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"line","x":0,"y":0,"w":0,"h":0,"props":{"weight":"fine","dash":"wavy","color":"#000000","label":"","points":[{"dx":0,"dy":0},{"dx":1,"dy":1}]}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"line","x":0,"y":0,"w":0,"h":0,"props":{"weight":"huge","dash":"solid","color":"#000000","label":"","points":[{"dx":0,"dy":0},{"dx":1,"dy":1}]}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"line","x":0,"y":0,"w":0,"h":0,"props":{"weight":"fine","dash":"solid","width":2,"color":"#000000","label":"","points":[{"dx":0,"dy":0},{"dx":1,"dy":1}]}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"line","x":0,"y":0,"w":0,"h":0,"props":{"weight":"fine","dash":"solid","route":"elbow","color":"#000000","label":"","points":[{"dx":0,"dy":0},{"dx":1,"dy":1}]}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"line","x":0,"y":0,"w":0,"h":0,"props":{"weight":"fine","dash":"solid","color":"#000000","label":"","points":[{"dx":0,"dy":0},{"dx":1,"dy":1}],"bends":[{"object":"b"}]}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"line","x":0,"y":0,"w":0,"h":0,"props":{"weight":"fine","dash":"solid","color":"#000000","label":"","points":[{"dx":0,"dy":0},{"dx":1,"dy":1}],"bends":[{"dx":1}]}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"line","x":0,"y":0,"w":0,"h":0,"props":{"weight":"fine","dash":"solid","color":"#000000","label":"","points":[{"dx":0,"dy":0},{"dx":1,"dy":1}],"bends":{"dx":1,"dy":1}}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"line","x":0,"y":0,"w":0,"h":0,"props":{"weight":"fine","dash":"solid","color":"#000000","label":"","points":[{"dx":0,"dy":0},{"object":"b","side":"N"}]}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"poi","x":0,"y":0,"w":10,"h":10,"props":{"label":"","color":"#000000","points":[]}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"poi","x":0,"y":0,"w":10,"h":10,"props":{"shape":"star","label":"","color":"#000000"}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"poi","x":0,"y":0,"w":10,"h":10,"props":{"shape":"rect","label":"","color":"#000000","icon":"skull"}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"poi","x":0,"y":0,"w":10,"h":10,"props":{"shape":"rect","label":"","color":"#000000","icon":"none"}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"poi","x":0,"y":0,"w":10,"h":10,"props":{"shape":"rect","label":"","color":"#000000","icon":null}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"poi","x":0,"y":0,"w":10,"h":10,"props":{"shape":"rect","label":"","color":"#000000","icon":4}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"line","x":0,"y":0,"w":0,"h":0,"props":{"weight":"fine","dash":"solid","color":"#000000","label":"","points":[{"dx":0,"dy":0},{"dx":1,"dy":1}],"icon":"star"}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"room","x":0,"y":0,"w":10,"h":10,"props":{"shape":"rect","label":"","color":"#000000","icon":"star"}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"note","x":1,"y":2,"w":30,"props":{"text":"t","color":"red","size":12}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"note","x":1,"y":2,"w":30,"h":40,"props":{"text":"t","color":"red","size":12}}}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"note","x":1,"y":2,"w":30,"h":40,"props":{"text":"t","color":"red","size":12,"wrap":"yes"}}}`,
		`{"op_id":"o","type":"update","id":"a","kind":"note","patch":{"props":{"text":"t","color":"red","size":12,"wrap":1}}}`,
	}

	for body in bodies {
		_, failure := parsed_op(t, body)
		testing.expectf(t, failure == .invalid_payload, "%s parsed as %v", body, failure)
	}
}

@(test)
line_props_carry_weight_dash_and_bends :: proc(t: ^testing.T) {
	bent, bent_failure := parsed_op(t, `{"op_id":"o","type":"add","object":{"id":"a","kind":"line","x":0,"y":0,"w":0,"h":0,"props":{"weight":"bold","dash":"dotted","color":"#000000","label":"","points":[{"dx":0,"dy":0},{"object":"b"}],"bends":[{"dx":25,"dy":-50},{"dx":75,"dy":12.5}]}}}`)
	plain, plain_failure := parsed_op(t, `{"op_id":"o","type":"add","object":{"id":"a","kind":"line","x":0,"y":0,"w":0,"h":0,"props":{"weight":"hair","dash":"dashed","color":"#000000","label":"","points":[{"dx":0,"dy":0},{"dx":1,"dy":1}]}}}`)

	testing.expect_value(t, bent_failure, Op_Parse_Failure.none)
	testing.expect_value(t, plain_failure, Op_Parse_Failure.none)

	line := bent.object.?.props.(core.Line_Props)
	testing.expect_value(t, line.weight, core.Line_Weight.bold)
	testing.expect_value(t, line.dash, core.Line_Dash.dotted)
	testing.expect_value(t, len(line.bends), 2)
	testing.expect_value(t, line.bends[1], core.Line_Bend{75, 12.5})

	unbent := plain.object.?.props.(core.Line_Props)
	testing.expect_value(t, unbent.weight, core.Line_Weight.hair)
	testing.expect_value(t, unbent.dash, core.Line_Dash.dashed)
	testing.expect_value(t, len(unbent.bends), 0)
}

line_op_with_decorations :: proc(decorations: string) -> string {
	return fmt.tprintf(`{{"op_id":"o","type":"add","object":{{"id":"a","kind":"line","x":0,"y":0,"w":0,"h":0,"props":{{"weight":"fine","dash":"solid","color":"#000000","label":"","points":[{{"dx":0,"dy":0}},{{"dx":1,"dy":1}}],"decorations":%s}}}}}}`, decorations)
}

@(test)
line_props_carry_decorations :: proc(t: ^testing.T) {
	decorated, failure := parsed_op(t, line_op_with_decorations(`["crossed","double"]`))

	testing.expect_value(t, failure, Op_Parse_Failure.none)
	testing.expect(t, slice.equal(decorated.object.?.props.(core.Line_Props).decorations, []core.Line_Decoration{.crossed, .double}))

	ordered := decorated
	(&ordered.object.?).props = core.Line_Props{decorations = []core.Line_Decoration{.double, .crossed}}
	testing.expect(t, strings.contains(marshalled_op(ordered), `"decorations":["double","crossed"]`))
}

@(test)
an_empty_decoration_list_is_not_sent :: proc(t: ^testing.T) {
	empty, failure := parsed_op(t, line_op_with_decorations(`[]`))

	testing.expect_value(t, failure, Op_Parse_Failure.none)
	testing.expect_value(t, len(empty.object.?.props.(core.Line_Props).decorations), 0)
	testing.expect(t, !strings.contains(marshalled_op(empty), `"decorations"`))
}

@(test)
malformed_decorations_are_an_invalid_payload :: proc(t: ^testing.T) {
	for decorations in ([]string{`["wavy"]`, `true`, `"double"`, `[1]`, `[null]`}) {
		_, failure := parsed_op(t, line_op_with_decorations(decorations))
		testing.expectf(t, failure == .invalid_payload, "%s parsed as %v", decorations, failure)
	}
}

meta_op_with_square_scale :: proc(scale: string) -> string {
	return fmt.tprintf(`{{"op_id":"o","type":"meta","patch":{{"square_scale":%s}}}}`, scale)
}

frame_op_with_square_scale :: proc(scale: string) -> string {
	return fmt.tprintf(`{{"op_id":"o","type":"add","object":{{"id":"a","kind":"frame","x":0,"y":0,"w":200,"h":150,"props":{{"weight":"fine","dash":"solid","color":"#000000","label":"","square_scale":%s}}}}}}`, scale)
}

@(test)
a_meta_patch_lists_a_scale_to_set_or_null_to_clear :: proc(t: ^testing.T) {
	op, failure := parsed_op(t, `{"op_id":"o","type":"meta","patch":{"square_scale":{"amount":0.125,"unit":" ft "},"hex_scale":null}}`)

	testing.expect_value(t, failure, Op_Parse_Failure.none)
	square, square_listed := op.meta.?.square_scale.?
	hex, hex_listed := op.meta.?.hex_scale.?
	testing.expect(t, square_listed && hex_listed)
	testing.expect_value(t, square, core.Scale{0.125, " ft "})
	testing.expect_value(t, hex, nil)
	testing.expect_value(t, marshalled_op(op), `{"op_id":"o","type":"meta","patch":{"square_scale":{"amount":0.125,"unit":" ft "},"hex_scale":null}}`)

	renamed, _ := parsed_op(t, `{"op_id":"o","type":"meta","patch":{"name":"Hall"}}`)
	testing.expect_value(t, renamed.meta.?.square_scale, nil)
	testing.expect_value(t, renamed.meta.?.hex_scale, nil)
	testing.expect_value(t, marshalled_op(renamed), `{"op_id":"o","type":"meta","patch":{"name":"Hall"}}`)
}

@(test)
a_frame_carries_the_scales_it_sets :: proc(t: ^testing.T) {
	op, failure := parsed_op(t, frame_op_with_square_scale(`{"amount":1.5,"unit":"m"}`))

	testing.expect_value(t, failure, Op_Parse_Failure.none)
	frame := op.object.?.props.(core.Frame_Props)
	testing.expect_value(t, frame.square_scale, core.Scale{1.5, "m"})
	testing.expect_value(t, frame.hex_scale, nil)
	testing.expect(t, strings.contains(marshalled_op(op), `"square_scale":{"amount":1.5,"unit":"m"}`))
	testing.expect(t, !strings.contains(marshalled_op(op), `"hex_scale"`))
}

@(test)
malformed_scales_are_an_invalid_payload :: proc(t: ^testing.T) {
	malformed := []string{`"5 ft"`, `5`, `[5,"ft"]`, `{"amount":"5","unit":"ft"}`, `{"amount":5,"unit":3}`, `{"amount":5}`, `{"unit":"ft"}`, `{"amount":5,"unit":"ft","per":"square"}`, `{"amount":null,"unit":"ft"}`}

	for scale in malformed {
		_, meta_failure := parsed_op(t, meta_op_with_square_scale(scale))
		testing.expectf(t, meta_failure == .invalid_payload, "meta scale %s parsed as %v", scale, meta_failure)

		_, frame_failure := parsed_op(t, frame_op_with_square_scale(scale))
		testing.expectf(t, frame_failure == .invalid_payload, "frame scale %s parsed as %v", scale, frame_failure)
	}

	_, failure := parsed_op(t, frame_op_with_square_scale(`null`))
	testing.expect_value(t, failure, Op_Parse_Failure.invalid_payload)
}

@(test)
a_snapshot_carries_both_chamber_scales :: proc(t: ^testing.T) {
	scratch := strings.builder_make(context.temp_allocator)
	meta := core.Chamber_Meta{name = "Vault", square_scale = core.Scale{0.0000001, "mi"}}
	frame := string(sse_render_frame(&scratch, "snapshot", nil, Snapshot_Body{client_id = "c1", meta = meta}))

	testing.expect(t, strings.contains(frame, `"meta":{"name":"Vault","skull":false,"square_scale":{"amount":1e-7,"unit":"mi"},"hex_scale":null}`), frame)
}

@(test)
outline_points_are_told_apart_from_no_points :: proc(t: ^testing.T) {
	absent, _ := parsed_op(t, `{"op_id":"o","type":"add","object":{"id":"a","kind":"room","x":0,"y":0,"w":10,"h":10,"props":{"shape":"rect","label":"","color":"#000000"}}}`)
	empty, _ := parsed_op(t, `{"op_id":"o","type":"add","object":{"id":"a","kind":"room","x":0,"y":0,"w":10,"h":10,"props":{"shape":"rect","label":"","color":"#000000","points":[]}}}`)

	_, absent_carried := absent.object.?.props.(core.Room_Props).points.?
	empty_points, empty_carried := empty.object.?.props.(core.Room_Props).points.?

	testing.expect(t, !absent_carried)
	testing.expect(t, empty_carried)
	testing.expect_value(t, len(empty_points), 0)
	testing.expect(t, strings.contains(marshalled_op(empty), `"points":[]`))
	testing.expect(t, !strings.contains(marshalled_op(absent), `"points"`))
}

@(test)
patched_props_are_read_as_the_named_kind :: proc(t: ^testing.T) {
	room, room_failure := parsed_op(t, `{"op_id":"o","type":"update","id":"a","kind":"room","patch":{"props":{"shape":"poly","label":"","color":"#000000","points":[]}}}`)
	poi, poi_failure := parsed_op(t, `{"op_id":"o","type":"update","id":"a","kind":"poi","patch":{"props":{"shape":"point","label":"","color":"#000000"}}}`)

	testing.expect_value(t, room_failure, Op_Parse_Failure.none)
	testing.expect_value(t, room.kind, core.Object_Kind.room)
	room_props := room.patch.?.props.(core.Room_Props)
	testing.expect_value(t, room_props.shape, core.Room_Shape.poly)
	_, carried := room_props.points.?
	testing.expect(t, carried)

	testing.expect_value(t, poi_failure, Op_Parse_Failure.none)
	testing.expect_value(t, poi.kind, core.Object_Kind.poi)
	testing.expect_value(t, poi.patch.?.props.(core.Poi_Props).shape, core.Poi_Shape.point)
}

@(test)
an_update_naming_an_unknown_kind_is_reported_like_an_add :: proc(t: ^testing.T) {
	for kind in ([]string{"statue", "shape"}) {
		_, failure := parsed_op(t, fmt.tprintf(`{{"op_id":"o","type":"update","id":"a","kind":"%s","patch":{{"x":1}}}}`, kind))
		testing.expectf(t, failure == .unknown_kind, "%s parsed as %v", kind, failure)
	}
}

@(test)
a_patch_naming_id_or_kind_is_left_to_the_core :: proc(t: ^testing.T) {
	op, failure := parsed_op(t, `{"op_id":"o","type":"update","id":"a","kind":"note","patch":{"kind":"room"}}`)

	testing.expect_value(t, failure, Op_Parse_Failure.none)
	testing.expect_value(t, op.patch.?.named_immutable, bit_set[core.Immutable_Field]{.kind})
}

@(test)
each_op_marshals_as_its_own_envelope :: proc(t: ^testing.T) {
	cases := [][2]string {
		{`{"op_id":"o","type":"update","id":"a","kind":"poi","patch":{"x":9}}`, "id kind op_id patch type"},
		{`{"op_id":"o","type":"delete","id":"a"}`, "id op_id type"},
		{`{"op_id":"o","type":"meta","patch":{"name":"Hall"}}`, "op_id patch type"},
		{`{"op_id":"o","type":"add","object":{"id":"a","kind":"room","x":0,"y":0,"w":40,"h":20,"props":{"shape":"rect","label":"","color":"red"}}}`, "object op_id type"},
	}

	for entry in cases {
		op, _ := parsed_op(t, entry[0])
		testing.expect_value(t, marshalled_keys(op, nil), entry[1])
	}

	update, _ := parsed_op(t, cases[0][0])
	testing.expect_value(t, marshalled_keys(update, "patch"), "x")
	testing.expect(t, strings.contains(marshalled_op(update), `"kind":"poi"`))

	add, _ := parsed_op(t, cases[3][0])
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
		`{"op_id":"o","type":"update","id":"a","kind":"note","patch":{"x":9},"age_ms":5}`,
		`{"op_id":"o","type":"delete","id":"a","age_ms":5}`,
		`{"op_id":"o","type":"add","object":{"id":"a","kind":"note","x":1,"y":2,"w":30,"h":40,"props":{"text":"t","color":"red","size":12,"wrap":true}},"age_ms":5}`,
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
		{`{"op_id":"o","type":"delete","id":"a"}`, 0, true},
		{`{"op_id":"o","type":"delete","id":"a","age_ms":0}`, 0, true},
		{`{"op_id":"o","type":"delete","id":"a","age_ms":60000}`, 60 * time.Second, true},
		{`{"op_id":"o","type":"delete","id":"a","age_ms":1e300}`, 60001 * time.Millisecond, true},
		{`{"op_id":"o","type":"delete","id":"a","age_ms":-1}`, 0, false},
		{`{"op_id":"o","type":"delete","id":"a","age_ms":1.5}`, 0, false},
		{`{"op_id":"o","type":"delete","id":"a","age_ms":"5"}`, 0, false},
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
	_, failure := parsed_op(t, strings.concatenate({`{"op_id":"`, strings.repeat("o", 65, context.temp_allocator), `","type":"delete","id":"a"}`}, context.temp_allocator))

	testing.expect_value(t, failure, Op_Parse_Failure.invalid_payload)
}

@(test)
a_batch_carries_its_ops_in_order :: proc(t: ^testing.T) {
	op, failure := parsed_op(t, `{"op_id":"b","type":"batch","age_ms":5,"ops":[{"type":"update","id":"a","kind":"note","patch":{"x":10}},{"type":"delete","id":"c"}]}`)

	testing.expect_value(t, failure, Op_Parse_Failure.none)
	testing.expect_value(t, op.op_id, "b")
	testing.expect_value(t, len(op.ops), 2)
	testing.expect_value(t, op.ops[0].type, core.Op_Type.update)
	testing.expect_value(t, op.ops[0].patch.?.x.?, 10.0)
	testing.expect_value(t, op.ops[1].id, "c")
}

@(test)
malformed_batches_are_invalid_payloads :: proc(t: ^testing.T) {
	bodies := []string {
		`{"op_id":"b","type":"batch","ops":[]}`,
		`{"op_id":"b","type":"batch","ops":{}}`,
		`{"op_id":"b","type":"batch","ops":[{"type":"meta","patch":{"name":"Hall"}}]}`,
		`{"op_id":"b","type":"batch","ops":[{"type":"batch","ops":[{"type":"delete","id":"a"}]}]}`,
		`{"op_id":"b","type":"batch","ops":[{"op_id":"x","type":"delete","id":"a"}]}`,
		`{"op_id":"b","type":"batch","ops":[{"type":"delete","id":"a","age_ms":0}]}`,
		`{"op_id":"b","type":"batch","ops":[{"type":"delete","id":"a","effects":[]}]}`,
		`{"op_id":"b","type":"batch","ops":[3]}`,
		`{"type":"batch","ops":[{"type":"delete","id":"a"}]}`,
	}

	for body in bodies {
		_, failure := parsed_op(t, body)
		testing.expectf(t, failure == .invalid_payload, "%s parsed as %v", body, failure)
	}
}

@(test)
a_z_beyond_the_limit_is_an_invalid_payload_alone_or_in_a_batch :: proc(t: ^testing.T) {
	note := `"kind":"note","x":1,"y":2,"w":30,"h":40,"props":{"text":"t","color":"red","size":12,"wrap":true}`
	bodies := []string {
		strings.concatenate({`{"op_id":"o","type":"add","object":{"id":"a",`, note, `,"z":9007199254740992}}`}, context.temp_allocator),
		strings.concatenate({`{"op_id":"o","type":"add","object":{"id":"a",`, note, `,"z":-9007199254740992}}`}, context.temp_allocator),
		`{"op_id":"o","type":"update","id":"a","kind":"note","patch":{"z":9007199254740992}}`,
		`{"op_id":"o","type":"update","id":"a","kind":"note","patch":{"z":-9007199254740992}}`,
		strings.concatenate({`{"op_id":"b","type":"batch","ops":[{"type":"add","object":{"id":"a",`, note, `,"z":9007199254740992}}]}`}, context.temp_allocator),
		`{"op_id":"b","type":"batch","ops":[{"type":"update","id":"a","kind":"note","patch":{"z":-9007199254740992}}]}`,
	}

	for body in bodies {
		_, failure := parsed_op(t, body)
		testing.expectf(t, failure == .invalid_payload, "%s parsed as %v", body, failure)
	}
}

@(test)
a_z_at_the_limit_is_kept :: proc(t: ^testing.T) {
	add, add_failure := parsed_op(t, `{"op_id":"o","type":"add","object":{"id":"a","kind":"note","x":1,"y":2,"w":30,"h":40,"z":-9007199254740991,"props":{"text":"t","color":"red","size":12,"wrap":true}}}`)
	update, update_failure := parsed_op(t, `{"op_id":"o","type":"update","id":"a","kind":"note","patch":{"z":9007199254740991}}`)

	testing.expect_value(t, add_failure, Op_Parse_Failure.none)
	testing.expect_value(t, add.object.?.z, -core.Z_LIMIT)
	testing.expect(t, !add.assign_z)
	testing.expect_value(t, update_failure, Op_Parse_Failure.none)
	testing.expect_value(t, update.patch.?.z.?, core.Z_LIMIT)
}

@(test)
a_revert_names_the_seq_it_reverts :: proc(t: ^testing.T) {
	op, failure := parsed_op(t, `{"op_id":"r","type":"revert","seq":42,"age_ms":5}`)

	testing.expect_value(t, failure, Op_Parse_Failure.none)
	testing.expect_value(t, op.type, core.Op_Type.revert)
	testing.expect_value(t, op.reverted_seq, i64(42))
}

@(test)
malformed_reverts_are_invalid_payloads :: proc(t: ^testing.T) {
	bodies := []string {
		`{"op_id":"r","type":"revert"}`,
		`{"op_id":"r","type":"revert","seq":"42"}`,
		`{"op_id":"r","type":"revert","seq":4.5}`,
		`{"op_id":"r","type":"revert","seq":42,"id":"a"}`,
		`{"op_id":"b","type":"batch","ops":[{"type":"revert","seq":42}]}`,
	}

	for body in bodies {
		_, failure := parsed_op(t, body)
		testing.expectf(t, failure == .invalid_payload, "%s parsed as %v", body, failure)
	}
}

@(test)
a_revert_event_carries_what_it_was_sent_with_and_what_it_applied :: proc(t: ^testing.T) {
	hall := core.Object{id = "hall", kind = .room, w = 40, h = 20, z = 1, props = core.Room_Props{shape = .rect, label = "", color = "red"}}
	ops := []core.Op{{type = .add, object = hall}, {type = .update, id = "a", kind = .note, patch = core.Object_Patch{x = 10}}, {type = .delete, id = "stool"}}

	wire := op_wire(core.Op{op_id = "r", type = .revert, reverted_seq = 7, ops = ops}, context.temp_allocator)
	encoded, _ := json.marshal(wire, {use_enum_names = true}, context.temp_allocator)

	expected := `{"op_id":"r","type":"revert","seq":7,"ops":[{"type":"add","object":{"id":"hall","kind":"room","parent":"","x":0,"y":0,"w":40,"h":20,"rot":0,"z":1,"props":{"shape":"rect","label":"","color":"red"}}},{"type":"update","id":"a","kind":"note","patch":{"x":10}},{"type":"delete","id":"stool","effects":[],"deleted":[]}]}`
	testing.expect_value(t, string(encoded), expected)
}

@(test)
a_batch_event_lists_its_ops_without_op_ids :: proc(t: ^testing.T) {
	effects := []core.Effect{{"scrap", core.Object_Patch{parent = "", x = 105, y = 106}}}
	ops := []core.Op{{type = .update, id = "a", kind = .note, patch = core.Object_Patch{x = 10}}, {type = .delete, id = "hall", effects = effects, deleted = []string{"scrap"}}, {type = .delete, id = "stool"}}

	wire := op_wire(core.Op{op_id = "b", type = .batch, ops = ops}, context.temp_allocator)
	encoded, _ := json.marshal(wire, {use_enum_names = true}, context.temp_allocator)

	expected := `{"op_id":"b","type":"batch","ops":[{"type":"update","id":"a","kind":"note","patch":{"x":10}},{"type":"delete","id":"hall","effects":[{"id":"scrap","patch":{"parent":"","x":105,"y":106}}],"deleted":["scrap"]},{"type":"delete","id":"stool","effects":[],"deleted":[]}]}`
	testing.expect_value(t, string(encoded), expected)
}
