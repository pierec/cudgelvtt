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

		room_text := marshal_stored(stored_props(core.Props(core.Room_Props{shape = .poly, points = vertices}), context.temp_allocator), context.temp_allocator)
		bends := []core.Line_Bend{{entry.value, entry.value}}
		line_text := marshal_stored(stored_props(core.Props(core.Line_Props{points = ends, bends = bends}), context.temp_allocator), context.temp_allocator)

		testing.expect(t, strings.contains(room_text, fmt.tprintf(`"y":%s}`, entry.text)), room_text)
		testing.expect(t, strings.contains(line_text, strings.concatenate({`"bends":[{"dx":`, entry.text, `,`}, context.temp_allocator)), line_text)

		room, room_ok := object_from_row(Object_Row{id = "r1", kind = .room, props = room_text}, context.temp_allocator)
		testing.expect(t, room_ok, room_text)
		testing.expect_value(t, (room.props.(core.Room_Props).points.? or_else nil)[0], core.Vertex{entry.value, entry.value})

		line, line_ok := object_from_row(Object_Row{id = "c1", kind = .line, props = line_text}, context.temp_allocator)
		testing.expect(t, line_ok, line_text)
		stored := line.props.(core.Line_Props)
		testing.expect_value(t, stored.bends[0], core.Line_Bend{entry.value, entry.value})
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

		bends := []core.Line_Bend{{entry.value, 0}}
		text := marshal_stored(stored_props(core.Props(core.Line_Props{bends = bends}), context.temp_allocator), context.temp_allocator)
		line, ok := object_from_row(Object_Row{id = "c1", kind = .line, props = text}, context.temp_allocator)
		testing.expect(t, ok, text)
		testing.expect_value(t, transmute(u64)line.props.(core.Line_Props).bends[0].dx, transmute(u64)entry.value)
	}
}

@(test)
lines_stored_before_bends_load_at_the_defaults :: proc(t: ^testing.T) {
	text := `{"width":4,"route":"elbow","color":"#6b5b45","label":"Path","points":[{"dx":1,"dy":2,"object":null},{"dx":0,"dy":0,"object":"r1"}]}`
	line, ok := object_from_row(Object_Row{id = "c1", kind = .line, props = text}, context.temp_allocator)
	testing.expect(t, ok, text)

	props := line.props.(core.Line_Props)
	testing.expect_value(t, props.weight, core.Line_Weight.fine)
	testing.expect_value(t, props.dash, core.Line_Dash.solid)
	testing.expect_value(t, len(props.bends), 0)
	testing.expect_value(t, props.color, "#6b5b45")
	testing.expect_value(t, props.label, "Path")
	testing.expect_value(t, props.points[0].(core.Free_End), core.Free_End{1, 2})
	testing.expect_value(t, props.points[1].(core.Attached_End).object, "r1")
}

@(test)
lines_stored_before_decorations_load_undecorated :: proc(t: ^testing.T) {
	text := `{"weight":"bold","dash":"dashed","color":"#6b5b45","label":"","points":[{"dx":1,"dy":2,"object":null},{"dx":0,"dy":0,"object":"r1"}]}`
	line, ok := object_from_row(Object_Row{id = "c1", kind = .line, props = text}, context.temp_allocator)

	testing.expect(t, ok, text)
	testing.expect(t, line.props.(core.Line_Props).decorations == nil)
	testing.expect(t, !strings.contains(marshal_stored(stored_props(line.props, context.temp_allocator), context.temp_allocator), `"decorations"`))
}

@(test)
stored_decorations_load_in_enum_order_without_unknown_values :: proc(t: ^testing.T) {
	text := `{"weight":"fine","dash":"solid","color":"#6b5b45","label":"","points":[{"dx":0,"dy":0},{"dx":1,"dy":1}],"decorations":["crossed","wavy","double"]}`
	line, ok := object_from_row(Object_Row{id = "c1", kind = .line, props = text}, context.temp_allocator)

	testing.expect(t, ok, text)
	decorations := line.props.(core.Line_Props).decorations
	testing.expect_value(t, len(decorations), 2)
	testing.expect_value(t, decorations[0], core.Line_Decoration.double)
	testing.expect_value(t, decorations[1], core.Line_Decoration.crossed)
	testing.expect(t, strings.contains(marshal_stored(stored_props(line.props, context.temp_allocator), context.temp_allocator), `"decorations":["double","crossed"]`))
}
