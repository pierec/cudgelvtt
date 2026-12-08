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
// are ignored: such a line loads `fine`, `solid` and without bends (ADR 0049). Lines stored before
// it gained decorations lack them and load undecorated, and a decoration this build does not know
// is left out (ADR 0057).
@(private = "file")
Stored_Line_Props :: struct {
	weight:      core.Line_Weight,
	dash:        core.Line_Dash,
	color:       string,
	label:       string,
	points:      []Stored_Line_End,
	bends:       []core.Line_Bend,
	label_at:    Maybe(core.Label_Offset),
	decorations: []string,
}

// POIs stored before [OBJ-15c] lack an `icon` and load without one, and an icon this build does not
// know is left out, so one unknown name cannot fail the chamber's load (ADR 0064).
@(private = "file")
Stored_Poi_Props :: struct {
	shape:    core.Poi_Shape,
	label:    string,
	color:    string,
	points:   Maybe([]core.Vertex),
	label_at: Maybe(core.Label_Offset),
	icon:     string,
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
	case .hex:
		return unmarshal_props(core.Hex_Props, text, allocator)

	case .room:
		return unmarshal_props(core.Room_Props, text, allocator)

	case .poi:
		return poi_props_from_stored(text, allocator)

	case .line:
		return line_props_from_stored(text, allocator)

	case .image:
		return unmarshal_props(core.Image_Props, text, allocator)

	case .note:
		return note_props_from_stored(text, allocator)

	case .frame:
		return unmarshal_props(core.Frame_Props, text, allocator)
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

	line := core.Line_Props {
		weight      = stored.weight,
		dash        = stored.dash,
		color       = stored.color,
		label       = stored.label,
		points      = ends,
		bends       = stored.bends,
		label_at    = stored.label_at,
		decorations = decorations_from_stored(stored.decorations, allocator),
	}

	return line, true
}

@(private = "file")
decorations_from_stored :: proc(names: []string, allocator: runtime.Allocator) -> []core.Line_Decoration {
	set: core.Line_Decorations
	for name in names {
		if decoration, known := reflect.enum_from_name(core.Line_Decoration, name); known {
			set += {decoration}
		}
	}

	return core.ordered_decorations(set, allocator)
}

@(private = "file")
poi_props_from_stored :: proc(text: string, allocator: runtime.Allocator) -> (props: core.Props, ok: bool) {
	stored: Stored_Poi_Props
	if json.unmarshal_string(text, &stored, allocator = allocator) != nil {
		return nil, false
	}

	poi := core.Poi_Props {
		shape    = stored.shape,
		label    = stored.label,
		color    = stored.color,
		points   = stored.points,
		label_at = stored.label_at,
	}

	if icon, known := reflect.enum_from_name(core.Poi_Icon, stored.icon); known {
		poi.icon = icon
	}

	return poi, true
}

@(private = "file")
note_props_from_stored :: proc(text: string, allocator: runtime.Allocator) -> (props: core.Props, ok: bool) {
	stored: Stored_Note_Props
	if json.unmarshal_string(text, &stored, allocator = allocator) != nil {
		return nil, false
	}

	return core.Note_Props{stored.text, stored.color, stored.size, stored.wrap.? or_else true}, true
}
