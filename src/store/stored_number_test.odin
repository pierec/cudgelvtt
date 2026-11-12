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
		doors := []core.Door{{.N, entry.value, 1, ""}}
		points := []core.Corridor_Point{core.Free_Point{entry.value, entry.value}, core.Attached_Point{"r1", .S, entry.value}}

		room_text := marshal_stored(core.Props(core.Room_Props{.rect, "", "", doors}), context.temp_allocator)
		corridor_text := marshal_stored(core.Props(core.Corridor_Props{entry.value, .manual, points}), context.temp_allocator)

		testing.expect(t, strings.contains(room_text, fmt.tprintf(`"t":%s,`, entry.text)), room_text)
		testing.expect(t, strings.contains(corridor_text, fmt.tprintf(`"width":%s,`, entry.text)), corridor_text)

		room, room_ok := object_from_row(Object_Row{id = "r1", kind = .room, props = room_text}, context.temp_allocator)
		testing.expect(t, room_ok, room_text)
		testing.expect_value(t, room.props.(core.Room_Props).doors[0].t, entry.value)

		corridor, corridor_ok := object_from_row(Object_Row{id = "c1", kind = .corridor, props = corridor_text}, context.temp_allocator)
		testing.expect(t, corridor_ok, corridor_text)
		stored := corridor.props.(core.Corridor_Props)
		testing.expect_value(t, stored.width, entry.value)
		testing.expect_value(t, stored.points[0].(core.Free_Point), core.Free_Point{entry.value, entry.value})
		testing.expect_value(t, stored.points[1].(core.Attached_Point).t, entry.value)
	}
}

@(test)
stored_props_read_back_bit_for_bit :: proc(t: ^testing.T) {
	for entry in STORED_NUMBER_CASES {
		if entry.value == 0 {
			continue
		}

		text := marshal_stored(core.Props(core.Corridor_Props{entry.value, .manual, nil}), context.temp_allocator)
		corridor, ok := object_from_row(Object_Row{id = "c1", kind = .corridor, props = text}, context.temp_allocator)
		testing.expect(t, ok, text)
		testing.expect_value(t, transmute(u64)corridor.props.(core.Corridor_Props).width, transmute(u64)entry.value)
	}
}
