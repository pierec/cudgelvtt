package store

import "core:fmt"
import "core:strings"
import "core:testing"

import "../core"

@(private = "file")
Stored_Number_Case :: struct {
	value: f64,
	text:  string,
}

@(private = "file")
STORED_NUMBER_CASES := []Stored_Number_Case {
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
stored_props_keep_every_float :: proc(t: ^testing.T) {
	for entry in STORED_NUMBER_CASES {
		vertices := []core.Vertex{{entry.value, entry.value}}
		ends := []core.Line_End{core.Free_End{entry.value, entry.value}, core.Attached_End{"r1"}}

		room_text := marshal_stored(core.Props(core.Outline_Props{shape = .poly, points = vertices}), context.temp_allocator)
		line_text := marshal_stored(core.Props(core.Line_Props{width = entry.value, points = ends}), context.temp_allocator)

		testing.expect(t, strings.contains(room_text, fmt.tprintf(`"y":%s}`, entry.text)), room_text)
		testing.expect(t, strings.contains(line_text, fmt.tprintf(`"width":%s,`, entry.text)), line_text)

		room, room_ok := object_from_row(Object_Row{id = "r1", kind = .room, props = room_text}, context.temp_allocator)
		testing.expect(t, room_ok, room_text)
		testing.expect_value(t, (room.props.(core.Outline_Props).points.? or_else nil)[0], core.Vertex{entry.value, entry.value})

		line, line_ok := object_from_row(Object_Row{id = "c1", kind = .line, props = line_text}, context.temp_allocator)
		testing.expect(t, line_ok, line_text)
		stored := line.props.(core.Line_Props)
		testing.expect_value(t, stored.width, entry.value)
		testing.expect_value(t, stored.points[0].(core.Free_End), core.Free_End{entry.value, entry.value})
		testing.expect_value(t, stored.points[1].(core.Attached_End).object, "r1")
	}
}

@(test)
stored_props_read_back_bit_for_bit :: proc(t: ^testing.T) {
	for entry in STORED_NUMBER_CASES {
		if entry.value == 0 {
			continue
		}

		text := marshal_stored(core.Props(core.Line_Props{width = entry.value}), context.temp_allocator)
		line, ok := object_from_row(Object_Row{id = "c1", kind = .line, props = text}, context.temp_allocator)
		testing.expect(t, ok, text)
		testing.expect_value(t, transmute(u64)line.props.(core.Line_Props).width, transmute(u64)entry.value)
	}
}
