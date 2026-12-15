package store

import "base:runtime"
import "core:encoding/json"
import "core:fmt"
import "core:reflect"

import "../core"

// The `objects.props` and `ops.payload` forms ([ARCH-7]): the shapes storage keeps, defined here
// at the adapter boundary rather than by the core's structs. Field order and omissions are the
// stored format, so they stand apart from the domain model even where they match it.
Stored_Object :: struct {
	id:     string,
	kind:   core.Object_Kind,
	parent: string,
	x:      f64,
	y:      f64,
	w:      f64,
	h:      f64,
	rot:    f64,
	z:      int,
	props:  Stored_Props,
}

Stored_Props :: union {
	Stored_Room_Props,
	Stored_Poi_Props,
	Stored_Line_Props,
	Stored_Image_Props,
	Stored_Note_Props,
	Stored_Frame_Props,
	Stored_Hex_Props,
}

Stored_Room_Props :: struct {
	shape:    core.Room_Shape,
	label:    string,
	color:    string,
	points:   Maybe([]Stored_Vertex) `json:",omitempty"`,
	label_at: Maybe(Stored_Label_Offset) `json:",omitempty"`,
}

// POIs stored before [OBJ-15c] lack an `icon` and load without one, and an icon this build does not
// know is left out, so one unknown name cannot fail the chamber's load (ADR 0064).
Stored_Poi_Props :: struct {
	shape:    core.Poi_Shape,
	label:    string,
	color:    string,
	points:   Maybe([]Stored_Vertex) `json:",omitempty"`,
	label_at: Maybe(Stored_Label_Offset) `json:",omitempty"`,
	icon:     string `json:",omitempty"`,
}

// At format 11 every line carries its `weight` and `dash` (ADR 0079): the 10-to-11 migration
// gave older lines the fine/solid reading they loaded under before (ADR 0049). Lines stored
// before decorations existed lack them and load undecorated, and a decoration this build does
// not know is left out (ADR 0057).
Stored_Line_Props :: struct {
	weight:      core.Line_Weight,
	dash:        core.Line_Dash,
	color:       string,
	label:       string,
	points:      []Stored_Line_End,
	bends:       []Stored_Line_Bend `json:",omitempty"`,
	label_at:    Maybe(Stored_Label_Offset) `json:",omitempty"`,
	decorations: []string `json:",omitempty"`,
}

Stored_Image_Props :: struct {
	file:      string,
	natural_w: int,
	natural_h: int,
	label:     string,
	label_at:  Maybe(Stored_Label_Offset) `json:",omitempty"`,
}

Stored_Note_Props :: struct {
	text:  string,
	color: string,
	size:  int,
	wrap:  bool,
}

Stored_Frame_Props :: struct {
	weight:       core.Line_Weight,
	dash:         core.Line_Dash,
	color:        string,
	label:        string,
	label_at:     Maybe(Stored_Label_Offset) `json:",omitempty"`,
	square_scale: Maybe(Stored_Scale) `json:",omitempty"`,
	hex_scale:    Maybe(Stored_Scale) `json:",omitempty"`,
}

Stored_Hex_Props :: struct {
	orientation: core.Hex_Orientation,
	label:       string,
	color:       string,
	label_at:    Maybe(Stored_Label_Offset) `json:",omitempty"`,
}

Stored_Vertex :: struct {
	x, y: f64,
}

Stored_Label_Offset :: struct {
	dx, dy: f64,
}

Stored_Line_Bend :: struct {
	dx, dy: f64,
}

Stored_Scale :: struct {
	amount: f64,
	unit:   string,
}

// A line end as `objects.props` stores it when written: a Free end's offsets, or the object an
// Attached end names.
Stored_Line_End :: union {
	Stored_Free_End,
	Stored_Attached_End,
}

Stored_Free_End :: struct {
	dx, dy: f64,
}

Stored_Attached_End :: struct {
	object: string,
}

// A line end as it is read back: the union json unmarshal takes the first variant it can fill, so
// it cannot tell an Attached end from a Free one, and the stored shapes are told apart by the
// `object` a Free end never carries, which old rows wrote as `null`.
@(private = "file")
Stored_Line_End_Row :: struct {
	dx:     f64,
	dy:     f64,
	object: Maybe(string),
}

@(private = "file")
Stored_Line_Props_Row :: struct {
	weight:      core.Line_Weight,
	dash:        core.Line_Dash,
	color:       string,
	label:       string,
	points:      []Stored_Line_End_Row,
	bends:       []Stored_Line_Bend,
	label_at:    Maybe(Stored_Label_Offset),
	decorations: []string,
}

// The conversions allocate from `allocator`, which callers pass as a temp allocator when they only
// mean to marshal the result at once.

stored_object :: proc(object: core.Object, allocator: runtime.Allocator) -> Stored_Object {
	return Stored_Object {
		id = object.id,
		kind = object.kind,
		parent = object.parent,
		x = object.x,
		y = object.y,
		w = object.w,
		h = object.h,
		rot = object.rot,
		z = object.z,
		props = stored_props(object.props, allocator),
	}
}

stored_props :: proc(props: core.Props, allocator: runtime.Allocator) -> Stored_Props {
	switch typed in props {
	case core.Room_Props:
		return Stored_Room_Props {
			shape = typed.shape,
			label = typed.label,
			color = typed.color,
			points = vertices_stored(typed.points, allocator),
			label_at = label_offset_stored(typed.label_at),
		}

	case core.Poi_Props:
		return Stored_Poi_Props {
			shape = typed.shape,
			label = typed.label,
			color = typed.color,
			points = vertices_stored(typed.points, allocator),
			label_at = label_offset_stored(typed.label_at),
			icon = poi_icon_stored(typed.icon),
		}

	case core.Line_Props:
		return Stored_Line_Props {
			weight = typed.weight,
			dash = typed.dash,
			color = typed.color,
			label = typed.label,
			points = line_ends_stored(typed.points, allocator),
			bends = line_bends_stored(typed.bends, allocator),
			label_at = label_offset_stored(typed.label_at),
			decorations = decoration_names_stored(typed.decorations, allocator),
		}

	case core.Image_Props:
		return Stored_Image_Props {
			file = typed.file,
			natural_w = typed.natural_w,
			natural_h = typed.natural_h,
			label = typed.label,
			label_at = label_offset_stored(typed.label_at),
		}

	case core.Note_Props:
		return Stored_Note_Props{text = typed.text, color = typed.color, size = typed.size, wrap = typed.wrap}

	case core.Frame_Props:
		return Stored_Frame_Props {
			weight = typed.weight,
			dash = typed.dash,
			color = typed.color,
			label = typed.label,
			label_at = label_offset_stored(typed.label_at),
			square_scale = stored_scale_value(typed.square_scale),
			hex_scale = stored_scale_value(typed.hex_scale),
		}

	case core.Hex_Props:
		return Stored_Hex_Props {
			orientation = typed.orientation,
			label = typed.label,
			color = typed.color,
			label_at = label_offset_stored(typed.label_at),
		}
	}

	return nil
}

stored_scale_value :: proc(scale: Maybe(core.Scale)) -> Maybe(Stored_Scale) {
	if carried, is_carried := scale.?; is_carried {
		return Stored_Scale{amount = carried.amount, unit = carried.unit}
	}

	return nil
}

core_scale_value :: proc(scale: Maybe(Stored_Scale)) -> Maybe(core.Scale) {
	if carried, is_carried := scale.?; is_carried {
		return core.Scale{amount = carried.amount, unit = carried.unit}
	}

	return nil
}

@(private = "file")
label_offset_stored :: proc(offset: Maybe(core.Label_Offset)) -> Maybe(Stored_Label_Offset) {
	if carried, is_carried := offset.?; is_carried {
		return Stored_Label_Offset{carried.dx, carried.dy}
	}

	return nil
}

@(private = "file")
label_offset_from_stored :: proc(offset: Maybe(Stored_Label_Offset)) -> Maybe(core.Label_Offset) {
	if carried, is_carried := offset.?; is_carried {
		return core.Label_Offset{carried.dx, carried.dy}
	}

	return nil
}

@(private = "file")
vertices_stored :: proc(points: Maybe([]core.Vertex), allocator: runtime.Allocator) -> Maybe([]Stored_Vertex) {
	carried, is_carried := points.?
	if !is_carried {
		return nil
	}

	stored := make([]Stored_Vertex, len(carried), allocator)
	for vertex, index in carried {
		stored[index] = Stored_Vertex{vertex.x, vertex.y}
	}

	return stored
}

@(private = "file")
vertices_from_stored :: proc(points: Maybe([]Stored_Vertex), allocator: runtime.Allocator) -> Maybe([]core.Vertex) {
	carried, is_carried := points.?
	if !is_carried {
		return nil
	}

	vertices := make([]core.Vertex, len(carried), allocator)
	for vertex, index in carried {
		vertices[index] = core.Vertex{vertex.x, vertex.y}
	}
	delete(carried, allocator)

	return vertices
}

line_ends_stored :: proc(points: []core.Line_End, allocator: runtime.Allocator) -> []Stored_Line_End {
	if raw_data(points) == nil {
		return nil
	}

	stored := make([]Stored_Line_End, len(points), allocator)
	for end, index in points {
		switch typed in end {
		case core.Free_End:
			stored[index] = Stored_Free_End{typed.dx, typed.dy}

		case core.Attached_End:
			stored[index] = Stored_Attached_End{typed.object}
		}
	}

	return stored
}

@(private = "file")
line_bends_stored :: proc(bends: []core.Line_Bend, allocator: runtime.Allocator) -> []Stored_Line_Bend {
	if len(bends) == 0 {
		return nil
	}

	stored := make([]Stored_Line_Bend, len(bends), allocator)
	for bend, index in bends {
		stored[index] = Stored_Line_Bend{bend.dx, bend.dy}
	}

	return stored
}

@(private = "file")
bends_from_stored :: proc(bends: []Stored_Line_Bend, allocator: runtime.Allocator) -> []core.Line_Bend {
	if bends == nil {
		return nil
	}

	converted := make([]core.Line_Bend, len(bends), allocator)
	for bend, index in bends {
		converted[index] = core.Line_Bend{bend.dx, bend.dy}
	}
	delete(bends, allocator)

	return converted
}

@(private = "file")
decoration_names_stored :: proc(decorations: []core.Line_Decoration, allocator: runtime.Allocator) -> []string {
	if len(decorations) == 0 {
		return nil
	}

	names := make([]string, len(decorations), allocator)
	for decoration, index in decorations {
		names[index] = fmt.tprint(decoration)
	}

	return names
}

@(private = "file")
poi_icon_stored :: proc(icon: Maybe(core.Poi_Icon)) -> string {
	if carried, is_carried := icon.?; is_carried {
		return fmt.tprint(carried)
	}

	return ""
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
		return hex_props_from_stored(text, allocator)

	case .room:
		return room_props_from_stored(text, allocator)

	case .poi:
		return poi_props_from_stored(text, allocator)

	case .line:
		return line_props_from_stored(text, allocator)

	case .image:
		return image_props_from_stored(text, allocator)

	case .note:
		return note_props_from_stored(text, allocator)

	case .frame:
		return frame_props_from_stored(text, allocator)
	}

	return nil, false
}

@(private = "file")
unmarshal_stored :: proc($T: typeid, text: string, allocator: runtime.Allocator) -> (decoded: T, ok: bool) {
	if json.unmarshal_string(text, &decoded, allocator = allocator) != nil {
		return {}, false
	}

	return decoded, true
}

@(private = "file")
room_props_from_stored :: proc(text: string, allocator: runtime.Allocator) -> (props: core.Props, ok: bool) {
	stored := unmarshal_stored(Stored_Room_Props, text, allocator) or_return

	return core.Room_Props {
		shape = stored.shape,
		label = stored.label,
		color = stored.color,
		points = vertices_from_stored(stored.points, allocator),
		label_at = label_offset_from_stored(stored.label_at),
	}, true
}

@(private = "file")
hex_props_from_stored :: proc(text: string, allocator: runtime.Allocator) -> (props: core.Props, ok: bool) {
	stored := unmarshal_stored(Stored_Hex_Props, text, allocator) or_return

	return core.Hex_Props {
		orientation = stored.orientation,
		label = stored.label,
		color = stored.color,
		label_at = label_offset_from_stored(stored.label_at),
	}, true
}

@(private = "file")
image_props_from_stored :: proc(text: string, allocator: runtime.Allocator) -> (props: core.Props, ok: bool) {
	stored := unmarshal_stored(Stored_Image_Props, text, allocator) or_return

	return core.Image_Props {
		file = stored.file,
		natural_w = stored.natural_w,
		natural_h = stored.natural_h,
		label = stored.label,
		label_at = label_offset_from_stored(stored.label_at),
	}, true
}

@(private = "file")
note_props_from_stored :: proc(text: string, allocator: runtime.Allocator) -> (props: core.Props, ok: bool) {
	stored := unmarshal_stored(Stored_Note_Props, text, allocator) or_return

	return core.Note_Props{text = stored.text, color = stored.color, size = stored.size, wrap = stored.wrap}, true
}

@(private = "file")
frame_props_from_stored :: proc(text: string, allocator: runtime.Allocator) -> (props: core.Props, ok: bool) {
	stored := unmarshal_stored(Stored_Frame_Props, text, allocator) or_return

	return core.Frame_Props {
		weight = stored.weight,
		dash = stored.dash,
		color = stored.color,
		label = stored.label,
		label_at = label_offset_from_stored(stored.label_at),
		square_scale = core_scale_value(stored.square_scale),
		hex_scale = core_scale_value(stored.hex_scale),
	}, true
}

@(private = "file")
line_props_from_stored :: proc(text: string, allocator: runtime.Allocator) -> (props: core.Props, ok: bool) {
	stored := unmarshal_stored(Stored_Line_Props_Row, text, allocator) or_return

	ends := make([]core.Line_End, len(stored.points), allocator)
	for end, index in stored.points {
		if object, attached := end.object.?; attached {
			ends[index] = core.Attached_End{object}
		} else {
			ends[index] = core.Free_End{end.dx, end.dy}
		}
	}
	delete(stored.points, allocator)

	line := core.Line_Props {
		weight      = stored.weight,
		dash        = stored.dash,
		color       = stored.color,
		label       = stored.label,
		points      = ends,
		bends       = bends_from_stored(stored.bends, allocator),
		label_at    = label_offset_from_stored(stored.label_at),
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
	delete(names, allocator)

	return core.ordered_decorations(set, allocator)
}

@(private = "file")
poi_props_from_stored :: proc(text: string, allocator: runtime.Allocator) -> (props: core.Props, ok: bool) {
	stored := unmarshal_stored(Stored_Poi_Props, text, allocator) or_return

	poi := core.Poi_Props {
		shape    = stored.shape,
		label    = stored.label,
		color    = stored.color,
		points   = vertices_from_stored(stored.points, allocator),
		label_at = label_offset_from_stored(stored.label_at),
	}

	if icon, known := reflect.enum_from_name(core.Poi_Icon, stored.icon); known {
		poi.icon = icon
	}

	return poi, true
}
