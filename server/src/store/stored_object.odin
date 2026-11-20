package store

import "base:runtime"
import "core:encoding/json"
import "core:reflect"

import "../core"

// A line end as `objects.props` stores it: a Free end's offsets, or the object an Attached end names.
@(private = "file")
Stored_Line_End :: struct {
	dx:     f64,
	dy:     f64,
	object: Maybe(string),
}

// Lines stored before [OBJ-14] gained a weight, a dash and bends carry a `width` and a `route`, which
// are ignored: such a line loads `fine`, `solid` and without bends (ADR 0049).
@(private = "file")
Stored_Line_Props :: struct {
	weight:   core.Line_Weight,
	dash:     core.Line_Dash,
	color:    string,
	label:    string,
	points:   []Stored_Line_End,
	bends:    []core.Line_Bend,
	label_at: Maybe(core.Label_Offset),
}

// Notes stored before [OBJ-9] gained `wrap` lack it and were drawn wrapped (ADR 0046).
@(private = "file")
Stored_Note_Props :: struct {
	text:  string,
	color: string,
	size:  int,
	wrap:  Maybe(bool),
}

@(private)
object_from_row :: proc(row: Object_Row, allocator: runtime.Allocator) -> (object: core.Object, ok: bool) {
	props := props_from_stored(row.kind, row.props, allocator) or_return

	return core.Object{row.id, row.kind, row.parent, row.x, row.y, row.w, row.h, row.rot, row.z, props}, true
}

@(private)
kind_from_stored :: proc(text: string) -> (kind: core.Object_Kind, ok: bool) {
	return reflect.enum_from_name(core.Object_Kind, text)
}

@(private = "file")
props_from_stored :: proc(kind: core.Object_Kind, text: string, allocator: runtime.Allocator) -> (props: core.Props, ok: bool) {
	switch kind {
	case .room:
		return unmarshal_props(core.Room_Props, text, allocator)

	case .poi:
		return unmarshal_props(core.Poi_Props, text, allocator)

	case .line:
		return line_props_from_stored(text, allocator)

	case .image:
		return unmarshal_props(core.Image_Props, text, allocator)

	case .note:
		return note_props_from_stored(text, allocator)
	}

	return nil, false
}

@(private = "file")
unmarshal_props :: proc($T: typeid, text: string, allocator: runtime.Allocator) -> (props: core.Props, ok: bool) {
	decoded: T
	if json.unmarshal_string(text, &decoded, allocator = allocator) != nil {
		return nil, false
	}

	return decoded, true
}

@(private = "file")
line_props_from_stored :: proc(text: string, allocator: runtime.Allocator) -> (props: core.Props, ok: bool) {
	stored: Stored_Line_Props
	if json.unmarshal_string(text, &stored, allocator = allocator) != nil {
		return nil, false
	}

	ends := make([]core.Line_End, len(stored.points), allocator)
	for end, index in stored.points {
		if object, attached := end.object.?; attached {
			ends[index] = core.Attached_End{object}
		} else {
			ends[index] = core.Free_End{end.dx, end.dy}
		}
	}

	return core.Line_Props{stored.weight, stored.dash, stored.color, stored.label, ends, stored.bends, stored.label_at}, true
}

@(private = "file")
note_props_from_stored :: proc(text: string, allocator: runtime.Allocator) -> (props: core.Props, ok: bool) {
	stored: Stored_Note_Props
	if json.unmarshal_string(text, &stored, allocator = allocator) != nil {
		return nil, false
	}

	return core.Note_Props{stored.text, stored.color, stored.size, stored.wrap.? or_else true}, true
}
