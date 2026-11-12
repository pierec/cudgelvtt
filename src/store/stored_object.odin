package store

import "base:runtime"
import "core:encoding/json"
import "core:reflect"

import "../core"

// A corridor point as `objects.props` stores it: a free point's offsets, or an attached point's room
// with either its wall position or its door number.
@(private = "file")
Stored_Corridor_Point :: struct {
	dx:   f64,
	dy:   f64,
	room: Maybe(string),
	side: core.Compass,
	t:    f64,
	door: Maybe(int),
}

@(private = "file")
Stored_Corridor_Props :: struct {
	width:  f64,
	route:  core.Corridor_Route,
	points: []Stored_Corridor_Point,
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

	case .corridor:
		return corridor_props_from_stored(text, allocator)

	case .image:
		return unmarshal_props(core.Image_Props, text, allocator)

	case .note:
		return unmarshal_props(core.Note_Props, text, allocator)

	case .shape:
		return unmarshal_props(core.Shape_Props, text, allocator)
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
corridor_props_from_stored :: proc(text: string, allocator: runtime.Allocator) -> (props: core.Props, ok: bool) {
	stored: Stored_Corridor_Props
	if json.unmarshal_string(text, &stored, allocator = allocator) != nil {
		return nil, false
	}

	points := make([]core.Corridor_Point, len(stored.points), allocator)
	for point, index in stored.points {
		room, attached := point.room.?
		door, door_attached := point.door.?

		switch {
		case attached && door_attached:
			points[index] = core.Door_Attached_Point{room, door}

		case attached:
			points[index] = core.Attached_Point{room, point.side, point.t}

		case:
			points[index] = core.Free_Point{point.dx, point.dy}
		}
	}

	return core.Corridor_Props{stored.width, stored.route, points}, true
}
