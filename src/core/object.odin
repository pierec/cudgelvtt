package core

import "base:runtime"
import "core:strings"

Object_Kind :: enum {
	room,
	corridor,
	image,
	note,
	shape,
}

Shape :: enum {
	rect,
	ellipse,
	triangle,
	hex,
}

Compass :: enum {
	N,
	NE,
	E,
	SE,
	S,
	SW,
	W,
	NW,
}

Door :: struct {
	side:  Compass,
	t:     f64,
	n:     int,
	label: string,
}

Room_Props :: struct {
	shape: Shape,
	label: string,
	color: string,
	doors: []Door,
}

Free_Point :: struct {
	dx, dy: f64,
}

Attached_Point :: struct {
	room: string,
	side: Compass,
	t:    f64,
}

Door_Attached_Point :: struct {
	room: string,
	door: int,
}

Corridor_Point :: union {
	Free_Point,
	Attached_Point,
	Door_Attached_Point,
}

// How a corridor runs between its ends ([OBJ-11]): a connector holds only its two ends, a manual corridor
// keeps its hand-placed middle points ([OPS-10u]).
Corridor_Route :: enum {
	straight,
	elbow,
	manual,
}

Corridor_Props :: struct {
	width:  f64,
	route:  Corridor_Route,
	points: []Corridor_Point,
}

Image_Props :: struct {
	file:      string,
	natural_w: int,
	natural_h: int,
}

Note_Props :: struct {
	text:  string,
	color: string,
	size:  int,
}

Shape_Props :: struct {
	shape: Shape,
	color: string,
}

Props :: union {
	Room_Props,
	Corridor_Props,
	Image_Props,
	Note_Props,
	Shape_Props,
}

Object :: struct {
	id:     string,
	kind:   Object_Kind,
	parent: string,
	x:      f64,
	y:      f64,
	w:      f64,
	h:      f64,
	rot:    f64,
	z:      int,
	props:  Props,
}

Immutable_Field :: enum {
	id,
	kind,
}

// A nil field is not listed in the patch and stays untouched ([OPS-3]).
Object_Patch :: struct {
	parent:          Maybe(string),
	x:               Maybe(f64),
	y:               Maybe(f64),
	w:               Maybe(f64),
	h:               Maybe(f64),
	rot:             Maybe(f64),
	z:               Maybe(int),
	props:           Props,
	named_immutable: bit_set[Immutable_Field],
}

props_kind :: proc(props: Props) -> (kind: Object_Kind, ok: bool) {
	switch _ in props {
	case Room_Props:
		return .room, true

	case Corridor_Props:
		return .corridor, true

	case Image_Props:
		return .image, true

	case Note_Props:
		return .note, true

	case Shape_Props:
		return .shape, true
	}

	return {}, false
}

attached_room :: proc(point: Corridor_Point) -> (room: string, is_attached: bool) {
	#partial switch attached in point {
	case Attached_Point:
		return attached.room, true

	case Door_Attached_Point:
		return attached.room, true
	}

	return "", false
}

patched_object :: proc(object: Object, patch: Object_Patch) -> Object {
	patched := object

	if parent, listed := patch.parent.?; listed {
		patched.parent = parent
	}

	if x, listed := patch.x.?; listed {
		patched.x = x
	}

	if y, listed := patch.y.?; listed {
		patched.y = y
	}

	if w, listed := patch.w.?; listed {
		patched.w = w
	}

	if h, listed := patch.h.?; listed {
		patched.h = h
	}

	if rot, listed := patch.rot.?; listed {
		patched.rot = rot
	}

	if z, listed := patch.z.?; listed {
		patched.z = z
	}

	if patch.props != nil {
		patched.props = patch.props
	}

	return patched
}

clone_object :: proc(object: Object, allocator: runtime.Allocator) -> Object {
	cloned := object
	cloned.id = strings.clone(object.id, allocator)
	cloned.parent = strings.clone(object.parent, allocator)
	cloned.props = clone_props(object.props, allocator)

	return cloned
}

free_object :: proc(object: Object, allocator: runtime.Allocator) {
	delete(object.id, allocator)
	delete(object.parent, allocator)
	free_props(object.props, allocator)
}

@(private = "file")
clone_props :: proc(props: Props, allocator: runtime.Allocator) -> Props {
	switch typed in props {
	case Room_Props:
		cloned := typed
		cloned.label = strings.clone(typed.label, allocator)
		cloned.color = strings.clone(typed.color, allocator)
		cloned.doors = clone_slice(typed.doors, allocator)
		for &door in cloned.doors {
			door.label = strings.clone(door.label, allocator)
		}
		return cloned

	case Corridor_Props:
		cloned := typed
		cloned.points = clone_slice(typed.points, allocator)
		for &point in cloned.points {
			#partial switch &attached in point {
			case Attached_Point:
				attached.room = strings.clone(attached.room, allocator)

			case Door_Attached_Point:
				attached.room = strings.clone(attached.room, allocator)
			}
		}
		return cloned

	case Image_Props:
		cloned := typed
		cloned.file = strings.clone(typed.file, allocator)
		return cloned

	case Note_Props:
		cloned := typed
		cloned.text = strings.clone(typed.text, allocator)
		cloned.color = strings.clone(typed.color, allocator)
		return cloned

	case Shape_Props:
		cloned := typed
		cloned.color = strings.clone(typed.color, allocator)
		return cloned
	}

	return nil
}

@(private = "file")
free_props :: proc(props: Props, allocator: runtime.Allocator) {
	switch typed in props {
	case Room_Props:
		delete(typed.label, allocator)
		delete(typed.color, allocator)
		for door in typed.doors {
			delete(door.label, allocator)
		}
		delete(typed.doors, allocator)

	case Corridor_Props:
		for point in typed.points {
			if room, is_attached := attached_room(point); is_attached {
				delete(room, allocator)
			}
		}
		delete(typed.points, allocator)

	case Image_Props:
		delete(typed.file, allocator)

	case Note_Props:
		delete(typed.text, allocator)
		delete(typed.color, allocator)

	case Shape_Props:
		delete(typed.color, allocator)
	}
}

@(private = "file")
clone_slice :: proc(source: []$T, allocator: runtime.Allocator) -> []T {
	cloned := make([]T, len(source), allocator)
	copy(cloned, source)

	return cloned
}
