package web

import "base:runtime"

import "../core"

// The wire form of an object and its props ([ARCH-7]): the shapes the JSON takes, defined here at
// the adapter boundary rather than by the core's structs. Field order and omissions are the wire
// format, so they stand apart from the domain model even where they match it.
Object_Wire :: struct {
	id:     string,
	kind:   core.Object_Kind,
	parent: string,
	x:      f64,
	y:      f64,
	w:      f64,
	h:      f64,
	rot:    f64,
	z:      int,
	props:  Props_Wire,
}

Props_Wire :: union {
	Room_Props_Wire,
	Poi_Props_Wire,
	Line_Props_Wire,
	Image_Props_Wire,
	Note_Props_Wire,
	Frame_Props_Wire,
	Hex_Props_Wire,
}

Room_Props_Wire :: struct {
	shape:    core.Room_Shape,
	label:    string,
	color:    string,
	points:   Maybe([]Vertex_Wire) `json:",omitempty"`,
	label_at: Maybe(Label_Offset_Wire) `json:",omitempty"`,
}

Poi_Props_Wire :: struct {
	shape:    core.Poi_Shape,
	label:    string,
	color:    string,
	points:   Maybe([]Vertex_Wire) `json:",omitempty"`,
	label_at: Maybe(Label_Offset_Wire) `json:",omitempty"`,
	icon:     Maybe(core.Poi_Icon) `json:",omitempty"`,
}

Line_Props_Wire :: struct {
	weight:      core.Line_Weight,
	dash:        core.Line_Dash,
	color:       string,
	label:       string,
	points:      []Line_End_Wire,
	bends:       []Line_Bend_Wire `json:",omitempty"`,
	label_at:    Maybe(Label_Offset_Wire) `json:",omitempty"`,
	decorations: []core.Line_Decoration `json:",omitempty"`,
}

Image_Props_Wire :: struct {
	file:      string,
	natural_w: int,
	natural_h: int,
	label:     string,
	label_at:  Maybe(Label_Offset_Wire) `json:",omitempty"`,
}

Note_Props_Wire :: struct {
	text:  string,
	color: string,
	size:  int,
	wrap:  bool,
}

Frame_Props_Wire :: struct {
	weight:       core.Line_Weight,
	dash:         core.Line_Dash,
	color:        string,
	label:        string,
	label_at:     Maybe(Label_Offset_Wire) `json:",omitempty"`,
	square_scale: Maybe(Scale_Wire) `json:",omitempty"`,
	hex_scale:    Maybe(Scale_Wire) `json:",omitempty"`,
}

Hex_Props_Wire :: struct {
	orientation: core.Hex_Orientation,
	label:       string,
	color:       string,
	label_at:    Maybe(Label_Offset_Wire) `json:",omitempty"`,
}

Vertex_Wire :: struct {
	x, y: f64,
}

Label_Offset_Wire :: struct {
	dx, dy: f64,
}

Line_Bend_Wire :: struct {
	dx, dy: f64,
}

Scale_Wire :: struct {
	amount: f64,
	unit:   string,
}

// A Free end's offsets, or the object an Attached end names.
Line_End_Wire :: union {
	Free_End_Wire,
	Attached_End_Wire,
}

Free_End_Wire :: struct {
	dx, dy: f64,
}

Attached_End_Wire :: struct {
	object: string,
}

// The snapshot's meta: a scale that is unset is sent as `null`, never omitted.
Chamber_Meta_Wire :: struct {
	name:         string,
	skull:        bool,
	square_scale: Maybe(Scale_Wire),
	hex_scale:    Maybe(Scale_Wire),
}

Peer_Wire :: struct {
	client_id: string,
	name:      string,
}

object_wire :: proc(object: core.Object, allocator := context.allocator) -> Object_Wire {
	return Object_Wire {
		id = object.id,
		kind = object.kind,
		parent = object.parent,
		x = object.x,
		y = object.y,
		w = object.w,
		h = object.h,
		rot = object.rot,
		z = object.z,
		props = props_wire(object.props, allocator),
	}
}

objects_wire :: proc(objects: []core.Object, allocator := context.allocator) -> []Object_Wire {
	wire := make([]Object_Wire, len(objects), allocator)

	for object, index in objects {
		wire[index] = object_wire(object, allocator)
	}

	return wire
}

meta_wire :: proc(meta: core.Chamber_Meta) -> Chamber_Meta_Wire {
	return Chamber_Meta_Wire {
		name = meta.name,
		skull = meta.skull,
		square_scale = scale_wire(meta.square_scale),
		hex_scale = scale_wire(meta.hex_scale),
	}
}

peer_wire :: proc(peer: core.Peer) -> Peer_Wire {
	return Peer_Wire{peer.client_id, peer.name}
}

peers_wire :: proc(peers: []core.Peer, allocator := context.allocator) -> []Peer_Wire {
	wire := make([]Peer_Wire, len(peers), allocator)

	for peer, index in peers {
		wire[index] = peer_wire(peer)
	}

	return wire
}

scale_wire :: proc(scale: Maybe(core.Scale)) -> Maybe(Scale_Wire) {
	if carried, is_carried := scale.?; is_carried {
		return Scale_Wire{amount = carried.amount, unit = carried.unit}
	}

	return nil
}

// A listed scale stays listed: a cleared scale is an inner nil, an unlisted one an outer nil.
listed_scale_wire :: proc(scale: Maybe(Maybe(core.Scale))) -> Maybe(Maybe(Scale_Wire)) {
	if listed, is_listed := scale.?; is_listed {
		return Maybe(Scale_Wire)(scale_wire(listed))
	}

	return nil
}

// The slices a conversion allocates are the caller's to free with delete_props_wire, unless the
// allocator is an arena (the snapshot's) that is destroyed whole.
props_wire :: proc(props: core.Props, allocator := context.allocator) -> Props_Wire {
	switch typed in props {
	case core.Room_Props:
		return Room_Props_Wire {
			shape = typed.shape,
			label = typed.label,
			color = typed.color,
			points = vertices_wire(typed.points, allocator),
			label_at = label_offset_wire(typed.label_at),
		}

	case core.Poi_Props:
		return Poi_Props_Wire {
			shape = typed.shape,
			label = typed.label,
			color = typed.color,
			points = vertices_wire(typed.points, allocator),
			label_at = label_offset_wire(typed.label_at),
			icon = typed.icon,
		}

	case core.Line_Props:
		return Line_Props_Wire {
			weight = typed.weight,
			dash = typed.dash,
			color = typed.color,
			label = typed.label,
			points = line_ends_wire(typed.points, allocator),
			bends = line_bends_wire(typed.bends, allocator),
			label_at = label_offset_wire(typed.label_at),
			decorations = typed.decorations,
		}

	case core.Image_Props:
		return Image_Props_Wire {
			file = typed.file,
			natural_w = typed.natural_w,
			natural_h = typed.natural_h,
			label = typed.label,
			label_at = label_offset_wire(typed.label_at),
		}

	case core.Note_Props:
		return Note_Props_Wire{text = typed.text, color = typed.color, size = typed.size, wrap = typed.wrap}

	case core.Frame_Props:
		return Frame_Props_Wire {
			weight = typed.weight,
			dash = typed.dash,
			color = typed.color,
			label = typed.label,
			label_at = label_offset_wire(typed.label_at),
			square_scale = scale_wire(typed.square_scale),
			hex_scale = scale_wire(typed.hex_scale),
		}

	case core.Hex_Props:
		return Hex_Props_Wire {
			orientation = typed.orientation,
			label = typed.label,
			color = typed.color,
			label_at = label_offset_wire(typed.label_at),
		}
	}

	return nil
}

delete_props_wire :: proc(wire: Props_Wire, allocator: runtime.Allocator) {
	switch typed in wire {
	case Room_Props_Wire:
		delete(typed.points.? or_else nil, allocator)

	case Poi_Props_Wire:
		delete(typed.points.? or_else nil, allocator)

	case Line_Props_Wire:
		delete(typed.points, allocator)
		delete(typed.bends, allocator)

	case Image_Props_Wire, Note_Props_Wire, Frame_Props_Wire, Hex_Props_Wire:
	}
}

@(private = "file")
label_offset_wire :: proc(offset: Maybe(core.Label_Offset)) -> Maybe(Label_Offset_Wire) {
	if carried, is_carried := offset.?; is_carried {
		return Label_Offset_Wire{carried.dx, carried.dy}
	}

	return nil
}

@(private = "file")
vertices_wire :: proc(points: Maybe([]core.Vertex), allocator: runtime.Allocator) -> Maybe([]Vertex_Wire) {
	carried, is_carried := points.?
	if !is_carried {
		return nil
	}

	wire := make([]Vertex_Wire, len(carried), allocator)
	for vertex, index in carried {
		wire[index] = Vertex_Wire{vertex.x, vertex.y}
	}

	return wire
}

@(private = "file")
line_bends_wire :: proc(bends: []core.Line_Bend, allocator: runtime.Allocator) -> []Line_Bend_Wire {
	if len(bends) == 0 {
		return nil
	}

	wire := make([]Line_Bend_Wire, len(bends), allocator)
	for bend, index in bends {
		wire[index] = Line_Bend_Wire{bend.dx, bend.dy}
	}

	return wire
}

line_ends_wire :: proc(points: []core.Line_End, allocator: runtime.Allocator) -> []Line_End_Wire {
	if raw_data(points) == nil {
		return nil
	}

	wire := make([]Line_End_Wire, len(points), allocator)
	for end, index in points {
		switch typed in end {
		case core.Free_End:
			wire[index] = Free_End_Wire{typed.dx, typed.dy}

		case core.Attached_End:
			wire[index] = Attached_End_Wire{typed.object}
		}
	}

	return wire
}
