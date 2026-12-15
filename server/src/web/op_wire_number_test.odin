package web

import "core:encoding/json"
import "core:fmt"
import "core:strings"
import "core:testing"

import "../core"

@(private = "file")
Wire_Number_Case :: struct {
	value: f64,
	text:  string,
}

@(private = "file")
WIRE_NUMBER_CASES := []Wire_Number_Case {
	{0.30000000000000004, "0.30000000000000004"},
	{1e-20, "1e-20"},
	{5e-324, "5e-324"},
	{1.7976931348623157e308, "1.7976931348623157e+308"},
	{-0.0, "0"},
	{0.5, "0.5"},
	{10, "10"},
	{123456.78901234567, "123456.78901234567"},
}

@(test)
an_op_event_carries_every_float_exactly :: proc(t: ^testing.T) {
	for entry in WIRE_NUMBER_CASES {
		scratch := strings.builder_make(context.temp_allocator)

		points := []core.Vertex{{entry.value, 0}}
		room := core.Object{id = "r1", kind = .room, x = entry.value, props = core.Room_Props{shape = .poly, points = points}}
		body := Op_Event_Body{1, "c1", op_wire(core.Op{op_id = "o1", type = .add, object = room}, context.temp_allocator), nil, []string{}}
		frame := string(sse_render_frame(&scratch, "op", 1, body))

		testing.expect(t, strings.contains(frame, fmt.tprintf(`"x":%s,`, entry.text)), frame)
		testing.expect(t, strings.contains(frame, strings.concatenate({`"points":[{"x":`, entry.text, ","}, context.temp_allocator)), frame)

		fields := frame_data(t, frame)
		object := fields["op"].(json.Object)["object"].(json.Object)
		vertex := object["props"].(json.Object)["points"].(json.Array)[0].(json.Object)
		testing.expect_value(t, wire_f64(object["x"]), entry.value)
		testing.expect_value(t, wire_f64(vertex["x"]), entry.value)
	}
}

@(test)
a_snapshot_carries_every_float_exactly :: proc(t: ^testing.T) {
	for entry in WIRE_NUMBER_CASES {
		scratch := strings.builder_make(context.temp_allocator)

		objects := []core.Object{{id = "n1", kind = .note, x = entry.value, props = core.Note_Props{}}}
		body := Snapshot_Body{client_id = "c1", objects = objects_wire(objects, context.temp_allocator)}
		frame := string(sse_render_frame(&scratch, "snapshot", nil, body))

		testing.expect(t, strings.contains(frame, fmt.tprintf(`"x":%s,`, entry.text)), frame)
		testing.expect_value(t, wire_f64(frame_data(t, frame)["objects"].(json.Array)[0].(json.Object)["x"]), entry.value)
	}
}

@(private = "file")
frame_data :: proc(t: ^testing.T, frame: string) -> json.Object {
	_, _, data := strings.partition(frame, "data: ")
	fields, ok := parse_json_object(strings.trim_right(data, "\n"))
	testing.expect(t, ok, frame)

	return fields
}

@(private = "file")
wire_f64 :: proc(value: json.Value) -> f64 {
	#partial switch number in value {
	case json.Integer:
		return f64(number)

	case json.Float:
		return number
	}

	return -1
}
