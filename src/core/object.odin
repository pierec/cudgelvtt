package core

import "base:runtime"
import "core:strings"

Object_Kind :: enum {
	room,
	line,
	image,
	note,
	shape,
	feature,
}

Shape :: enum {
	rect,
	ellipse,
	triangle,
	hex,
	poly,
}

MIN_POLYGON_POINTS :: 3
MAX_POLYGON_POINTS :: 64

// A polygon vertex as fractions of the object's `w × h` box ([OBJ-16]).
Vertex :: struct {
	x, y: f64,
}

// How far a drawn label sits from its default position, in world units ([OBJ-17]).
Label_Offset :: struct {
	dx, dy: f64,
}

// Rooms and shapes share one prop set ([OBJ-7], [OBJ-8]); only a polygon carries `points`. Absent
// `points` is nil, so even an empty list counts as carried ([OPS-10z]).
Outline_Props :: struct {
	shape:    Shape,
	label:    string,
	color:    string,
	points:   Maybe([]Vertex) `json:",omitempty"`,
	label_at: Maybe(Label_Offset) `json:",omitempty"`,
}

// A Free end, relative to the line's anchor ([OBJ-14]).
Free_End :: struct {
	dx, dy: f64,
}

// An end attached to a whole object, which it follows ([LINE-3b]).
Attached_End :: struct {
	object: string,
}

Line_End :: union {
	Free_End,
	Attached_End,
}

Line_Route :: enum {
	straight,
	elbow,
}

Line_Props :: struct {
	width:    f64,
	route:    Line_Route,
	color:    string,
	label:    string,
	points:   []Line_End,
	label_at: Maybe(Label_Offset) `json:",omitempty"`,
}

Feature_Props :: struct {
	label:    string,
	color:    string,
	label_at: Maybe(Label_Offset) `json:",omitempty"`,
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

Props :: union {
	Outline_Props,
	Line_Props,
	Image_Props,
	Note_Props,
	Feature_Props,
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

// Whether `props` are the prop set of `kind`.
props_fit_kind :: proc(props: Props, kind: Object_Kind) -> bool {
	switch _ in props {
	case Outline_Props:
		return kind == .room || kind == .shape

	case Line_Props:
		return kind == .line

	case Image_Props:
		return kind == .image

	case Note_Props:
		return kind == .note

	case Feature_Props:
		return kind == .feature
	}

	return false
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
	case Outline_Props:
		cloned := typed
		cloned.label = strings.clone(typed.label, allocator)
		cloned.color = strings.clone(typed.color, allocator)
		if points, carried := typed.points.?; carried {
			cloned.points = clone_slice(points, allocator)
		}
		return cloned

	case Line_Props:
		cloned := typed
		cloned.color = strings.clone(typed.color, allocator)
		cloned.label = strings.clone(typed.label, allocator)
		cloned.points = clone_slice(typed.points, allocator)
		for &end in cloned.points {
			if attached, is_attached := &end.(Attached_End); is_attached {
				attached.object = strings.clone(attached.object, allocator)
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

	case Feature_Props:
		cloned := typed
		cloned.label = strings.clone(typed.label, allocator)
		cloned.color = strings.clone(typed.color, allocator)
		return cloned
	}

	return nil
}

@(private = "file")
free_props :: proc(props: Props, allocator: runtime.Allocator) {
	switch typed in props {
	case Outline_Props:
		delete(typed.label, allocator)
		delete(typed.color, allocator)
		if points, carried := typed.points.?; carried {
			delete(points, allocator)
		}

	case Line_Props:
		delete(typed.color, allocator)
		delete(typed.label, allocator)
		for end in typed.points {
			if attached, is_attached := end.(Attached_End); is_attached {
				delete(attached.object, allocator)
			}
		}
		delete(typed.points, allocator)

	case Image_Props:
		delete(typed.file, allocator)

	case Note_Props:
		delete(typed.text, allocator)
		delete(typed.color, allocator)

	case Feature_Props:
		delete(typed.label, allocator)
		delete(typed.color, allocator)
	}
}

@(private = "file")
clone_slice :: proc(source: []$T, allocator: runtime.Allocator) -> []T {
	cloned := make([]T, len(source), allocator)
	copy(cloned, source)

	return cloned
}
