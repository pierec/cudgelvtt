package core

import "base:runtime"
import "core:slice"
import "core:strings"

Object_Kind :: enum {
	room,
	line,
	image,
	note,
	poi,
	frame,
	hex,
}

Room_Shape :: enum {
	rect,
	ellipse,
	poly,
}

// `rect` comes first, so a POI stored before POIs had a shape loads as the rect it was drawn as.
Poi_Shape :: enum {
	rect,
	point,
	poly,
	ellipse,
}

// A POI's optional symbol ([OBJ-15c]). No value means "none": a POI without an icon carries no
// `icon`, and `omitempty` never omits an enum's zero value (ADR 0064).
Poi_Icon :: enum {
	circle,
	square,
	triangle,
	diamond,
	star,
	cross,
}

OBJECT_ID_BYTES :: 36

// Whether a new object's id, or a beckon target's, is a uuid of any version in canonical lowercase
// form: 32 hexadecimal digits in groups of 8, 4, 4, 4 and 12 joined by hyphens. Only its shape is
// checked ([OPS-17]). An object stored under another id is still referred to by it.
valid_object_id :: proc(id: string) -> bool {
	if len(id) != OBJECT_ID_BYTES {
		return false
	}

	for char, at in transmute([]byte)id {
		switch at {
		case 8, 13, 18, 23:
			if char != '-' {
				return false
			}

		case:
			if !('0' <= char && char <= '9') && !('a' <= char && char <= 'f') {
				return false
			}
		}
	}

	return true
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

// Only a polygon carries `points`. Absent `points` is nil, so even an empty list counts as carried
// ([OPS-10z]).
Room_Props :: struct {
	shape:    Room_Shape,
	label:    string,
	color:    string,
	points:   Maybe([]Vertex) `json:",omitempty"`,
	label_at: Maybe(Label_Offset) `json:",omitempty"`,
}

Hex_Orientation :: enum {
	flat,
	pointy,
}

Hex_Props :: struct {
	orientation: Hex_Orientation,
	label:       string,
	color:       string,
	label_at:    Maybe(Label_Offset) `json:",omitempty"`,
}

// A room's props plus an optional `icon` ([OBJ-15c]); a separate type since the kinds diverge (ADR 0035).
Poi_Props :: struct {
	shape:    Poi_Shape,
	label:    string,
	color:    string,
	points:   Maybe([]Vertex) `json:",omitempty"`,
	label_at: Maybe(Label_Offset) `json:",omitempty"`,
	icon:     Maybe(Poi_Icon) `json:",omitempty"`,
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

// `fine` and `solid` come first, so they are the defaults (ADR 0049).
Line_Weight :: enum {
	fine,
	hair,
	bold,
}

Line_Dash :: enum {
	solid,
	dashed,
	dotted,
}

MAX_LINE_BENDS :: 32

// A point the line's curve passes through between its ends, relative to the line's anchor and fixed
// in the world ([OBJ-14c], [LINE-6]).
Line_Bend :: struct {
	dx, dy: f64,
}

// An overlay on a line's stroke; the declaration order is the order a line lists them in ([OBJ-14e]).
Line_Decoration :: enum {
	double,
	crossed,
}

Line_Decorations :: bit_set[Line_Decoration]

// A line has exactly two `points`, its ends; `bends` lie between them, in order. Its `decorations`
// are a set, held as a list so they travel and are stored as one ([OBJ-14d], ADR 0057).
Line_Props :: struct {
	weight:      Line_Weight,
	dash:        Line_Dash,
	color:       string,
	label:       string,
	points:      []Line_End,
	bends:       []Line_Bend `json:",omitempty"`,
	label_at:    Maybe(Label_Offset) `json:",omitempty"`,
	decorations: []Line_Decoration `json:",omitempty"`,
}

// The set a line's listed decorations name, and whether they name each value at most once ([OPS-13]).
decoration_set :: proc(listed: []Line_Decoration) -> (set: Line_Decorations, unrepeated: bool) {
	unrepeated = true

	for decoration in listed {
		unrepeated &&= decoration not_in set
		set += {decoration}
	}

	return set, unrepeated
}

// The decorations in `set` in the order a line lists them ([OBJ-14e]); none is nil ([OBJ-14d]).
ordered_decorations :: proc(set: Line_Decorations, allocator: runtime.Allocator) -> []Line_Decoration {
	if set == {} {
		return nil
	}

	ordered := make([]Line_Decoration, card(set), allocator)
	index := 0
	for decoration in Line_Decoration {
		if decoration in set {
			ordered[index] = decoration
			index += 1
		}
	}

	return ordered
}

// A frame groups rooms and objects under one border; it has a line's border styling and no fill. A
// frame that carries no scale of either kind follows the chamber's ([SCALE-4], [SCALE-5]).
Frame_Props :: struct {
	weight:       Line_Weight,
	dash:         Line_Dash,
	color:        string,
	label:        string,
	label_at:     Maybe(Label_Offset) `json:",omitempty"`,
	square_scale: Maybe(Scale) `json:",omitempty"`,
	hex_scale:    Maybe(Scale) `json:",omitempty"`,
}

Image_Props :: struct {
	file:      string,
	natural_w: int,
	natural_h: int,
	label:     string,
	label_at:  Maybe(Label_Offset) `json:",omitempty"`,
}

Note_Props :: struct {
	text:  string,
	color: string,
	size:  int,
	wrap:  bool,
}

Props :: union {
	Room_Props,
	Poi_Props,
	Line_Props,
	Image_Props,
	Note_Props,
	Frame_Props,
	Hex_Props,
}

// The largest z a client holds exactly, 2^53 - 1 ([OPS-19]); an assigned z stays within ±Z_LIMIT ([OBJ-4e]).
Z_LIMIT :: 9007199254740991

// Whether a z an op carries is within ±Z_LIMIT ([OPS-19]); a stored z is never judged by it.
@(private)
valid_z :: proc(z: int) -> bool {
	return -Z_LIMIT <= z && z <= Z_LIMIT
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
	case Room_Props:
		return kind == .room

	case Poi_Props:
		return kind == .poi

	case Line_Props:
		return kind == .line

	case Image_Props:
		return kind == .image

	case Note_Props:
		return kind == .note

	case Frame_Props:
		return kind == .frame

	case Hex_Props:
		return kind == .hex
	}

	return false
}

// Whether two prop sets hold the same values.
@(private)
props_equal :: proc(a, b: Props) -> bool {
	switch typed in a {
	case Room_Props:
		other, same_kind := b.(Room_Props)
		return same_kind && typed.shape == other.shape && typed.label == other.label && typed.color == other.color && vertices_equal(typed.points, other.points) && typed.label_at == other.label_at

	case Poi_Props:
		other, same_kind := b.(Poi_Props)
		return same_kind && typed.shape == other.shape && typed.label == other.label && typed.color == other.color && vertices_equal(typed.points, other.points) && typed.label_at == other.label_at && typed.icon == other.icon

	case Line_Props:
		other, same_kind := b.(Line_Props)
		return same_kind && slice.equal(typed.points, other.points) && line_props_equal_but_ends(typed, other)

	case Image_Props:
		other, same_kind := b.(Image_Props)
		return same_kind && typed == other

	case Note_Props:
		other, same_kind := b.(Note_Props)
		return same_kind && typed == other

	case Frame_Props:
		other, same_kind := b.(Frame_Props)
		return same_kind && typed == other

	case Hex_Props:
		other, same_kind := b.(Hex_Props)
		return same_kind && typed == other
	}

	return b == nil
}

// Whether two lines' props differ at most in their ends ([LINE-4b]).
@(private)
line_props_equal_but_ends :: proc(a, b: Line_Props) -> bool {
	return a.weight == b.weight && a.dash == b.dash && a.color == b.color && a.label == b.label && slice.equal(a.bends, b.bends) && a.label_at == b.label_at && slice.equal(a.decorations, b.decorations)
}

@(private = "file")
vertices_equal :: proc(a, b: Maybe([]Vertex)) -> bool {
	a_points, a_carried := a.?
	b_points, b_carried := b.?

	return a_carried == b_carried && slice.equal(a_points, b_points)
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

clone_patch :: proc(patch: Object_Patch, allocator: runtime.Allocator) -> Object_Patch {
	cloned := patch

	if parent, listed := patch.parent.?; listed {
		cloned.parent = strings.clone(parent, allocator)
	}

	if patch.props != nil {
		cloned.props = clone_props(patch.props, allocator)
	}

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
		cloned.points = clone_vertices(typed.points, allocator)
		return cloned

	case Poi_Props:
		cloned := typed
		cloned.label = strings.clone(typed.label, allocator)
		cloned.color = strings.clone(typed.color, allocator)
		cloned.points = clone_vertices(typed.points, allocator)
		return cloned

	case Line_Props:
		cloned := typed
		cloned.color = strings.clone(typed.color, allocator)
		cloned.label = strings.clone(typed.label, allocator)
		cloned.points = clone_line_ends(typed.points, allocator)
		cloned.bends = clone_slice(typed.bends, allocator)
		listed, _ := decoration_set(typed.decorations)
		cloned.decorations = ordered_decorations(listed, allocator)
		return cloned

	case Image_Props:
		cloned := typed
		cloned.file = strings.clone(typed.file, allocator)
		cloned.label = strings.clone(typed.label, allocator)
		return cloned

	case Note_Props:
		cloned := typed
		cloned.text = strings.clone(typed.text, allocator)
		cloned.color = strings.clone(typed.color, allocator)
		return cloned

	case Hex_Props:
		cloned := typed
		cloned.color = strings.clone(typed.color, allocator)
		cloned.label = strings.clone(typed.label, allocator)
		return cloned

	case Frame_Props:
		cloned := typed
		cloned.color = strings.clone(typed.color, allocator)
		cloned.label = strings.clone(typed.label, allocator)
		cloned.square_scale = clone_scale(typed.square_scale, allocator)
		cloned.hex_scale = clone_scale(typed.hex_scale, allocator)
		return cloned
	}

	return nil
}

@(private)
clone_line_ends :: proc(points: []Line_End, allocator: runtime.Allocator) -> []Line_End {
	cloned := clone_slice(points, allocator)

	for &end in cloned {
		if attached, is_attached := &end.(Attached_End); is_attached {
			attached.object = strings.clone(attached.object, allocator)
		}
	}

	return cloned
}

@(private = "file")
free_props :: proc(props: Props, allocator: runtime.Allocator) {
	switch typed in props {
	case Room_Props:
		delete(typed.label, allocator)
		delete(typed.color, allocator)
		delete(typed.points.? or_else nil, allocator)

	case Poi_Props:
		delete(typed.label, allocator)
		delete(typed.color, allocator)
		delete(typed.points.? or_else nil, allocator)

	case Line_Props:
		delete(typed.color, allocator)
		delete(typed.label, allocator)
		for end in typed.points {
			if attached, is_attached := end.(Attached_End); is_attached {
				delete(attached.object, allocator)
			}
		}
		delete(typed.points, allocator)
		delete(typed.bends, allocator)
		delete(typed.decorations, allocator)

	case Image_Props:
		delete(typed.file, allocator)
		delete(typed.label, allocator)

	case Note_Props:
		delete(typed.text, allocator)
		delete(typed.color, allocator)

	case Hex_Props:
		delete(typed.color, allocator)
		delete(typed.label, allocator)

	case Frame_Props:
		delete(typed.color, allocator)
		delete(typed.label, allocator)
		free_scale(typed.square_scale, allocator)
		free_scale(typed.hex_scale, allocator)
	}
}

@(private = "file")
clone_vertices :: proc(points: Maybe([]Vertex), allocator: runtime.Allocator) -> Maybe([]Vertex) {
	if vertices, carried := points.?; carried {
		return clone_slice(vertices, allocator)
	}

	return nil
}

@(private = "file")
clone_slice :: proc(source: []$T, allocator: runtime.Allocator) -> []T {
	cloned := make([]T, len(source), allocator)
	copy(cloned, source)

	return cloned
}
