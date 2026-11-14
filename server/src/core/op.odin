package core

import "core:slice"
import "core:strings"
import "core:time"

Op_Type :: enum {
	add,
	update,
	delete,
	clear,
	meta,
}

Meta_Patch :: struct {
	name:        Maybe(string),
	grid_period: Maybe(f64),
}

// Only the fields of the op's type are set; `kind` is set on an `update`, naming the kind of the
// object it patches ([OPS-3c]). `assign_z` marks an `add` whose object came without a `z` ([OBJ-4]).
Op :: struct {
	op_id:    string,
	type:     Op_Type,
	object:   Maybe(Object),
	id:       string,
	kind:     Object_Kind,
	patch:    Maybe(Object_Patch),
	meta:     Maybe(Meta_Patch),
	assign_z: bool,
}

// Effects are the changes a delete makes to other objects: a room delete unparents its children
// ([ROOM-6b]), and any delete frees the line ends attached to the deleted object ([LINE-4b]).
Op_Applied :: struct {
	seq:       i64,
	client_id: string,
	op:        Op,
	effects:   []Effect,
}

Effect :: struct {
	id:    string,
	patch: Object_Patch,
}

// What an applied op leaves in the chamber's state, so storage writes it without re-deriving it.
Projection_Change :: struct {
	meta:     Maybe(Chamber_Meta),
	cleared:  bool,
	upserted: []Object,
	removed:  []string,
}

Op_Rejection :: enum {
	none,
	invalid_payload,
	invalid_name,
	duplicate_id,
	stale_op,
	immutable_field,
	kind_mismatch,
	invalid_size,
	parent_not_room,
	invalid_attachment,
	invalid_grid_period,
	invalid_line,
	invalid_polygon,
	room_cannot_have_parent,
	line_cannot_have_parent,
	rotation_not_allowed,
	parent_without_coordinates,
	unknown_image,
	object_quota_exceeded,
	storage_failed,
}

// A nil seq is a no-op ([OPS-5]): the op names an object that does not exist. `age` is how long
// the op has been pending on its client ([OPS-8c]); an op pending too long is stale even if it
// already applied. A recent retry answers the seq it took when it applied ([OPS-8]).
submit_op :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op, age: time.Duration = 0) -> (seq: Maybe(i64), rejection: Op_Rejection) {
	if !valid_op_id(op.op_id) || age < 0 {
		return nil, .invalid_payload
	}

	if age > MAX_OP_AGE {
		return nil, .stale_op
	}

	if original, retried := recent_seq(&chamber.recent_ops, client.client_id, op.op_id, chambers.residency.clock()); retried {
		return original, .none
	}

	switch op.type {
	case .add:
		return add_object(chambers, chamber, client, op)

	case .update:
		return update_object(chambers, chamber, client, op)

	case .delete:
		return delete_object(chambers, chamber, client, op)

	case .clear:
		return clear_objects(chambers, chamber, client, op), .none

	case .meta:
		return update_meta(chambers, chamber, client, op)
	}

	return nil, .invalid_payload
}

validate_object :: proc(object: Object) -> Op_Rejection {
	if !props_fit_kind(object.props, object.kind) {
		return .invalid_payload
	}

	if !valid_size(object) {
		return .invalid_size
	}

	return .none
}

// `props_replaced` is false when the object keeps the props it already stored, which are not validated again.
@(private = "file")
validate_placed_object :: proc(chambers: ^Chambers, chamber: ^Chamber, object: Object, props_replaced: bool) -> Op_Rejection {
	if rejection := validate_object(object); rejection != .none {
		return rejection
	}

	if rejection := validate_structural_placement(object); rejection != .none {
		return rejection
	}

	if object.parent != "" && !is_live_room(chamber, object.parent) {
		return .parent_not_room
	}

	switch props in object.props {
	case Room_Props:
		if props_replaced && !valid_color(props.color) {
			return .invalid_payload
		}

		if props_replaced {
			return validate_polygon(props.shape == .poly, props.points)
		}

	case Poi_Props:
		if props_replaced && !valid_color(props.color) {
			return .invalid_payload
		}

		if props_replaced {
			return validate_polygon(props.shape == .poly, props.points)
		}

	case Line_Props:
		if props_replaced && !valid_color(props.color) {
			return .invalid_payload
		}

		return validate_line(chamber, props)

	case Image_Props:
		if props_replaced {
			return validate_image_file(chambers, chamber.id, props.file)
		}

	case Note_Props:
		if props_replaced && !valid_color(props.color) {
			return .invalid_payload
		}
	}

	return .none
}

// [OBJ-13]: `#` and six ASCII hex digits, in either case.
valid_color :: proc(color: string) -> bool {
	if len(color) != 7 || color[0] != '#' {
		return false
	}

	for digit in transmute([]u8)color[1:] {
		switch digit {
		case '0' ..= '9', 'a' ..= 'f', 'A' ..= 'F':
		case:
			return false
		}
	}

	return true
}

@(private = "file")
validate_structural_placement :: proc(object: Object) -> Op_Rejection {
	if object.parent != "" {
		#partial switch object.kind {
		case .room:
			return .room_cannot_have_parent

		case .line:
			return .line_cannot_have_parent
		}
	}

	if object.kind in STRUCTURAL_KINDS && object.rot != 0 {
		return .rotation_not_allowed
	}

	return .none
}

// The kinds that never rotate ([OBJ-5b]).
@(private = "file")
STRUCTURAL_KINDS :: bit_set[Object_Kind]{.room, .line, .poi}

// [OBJ-16]: 3 to 64 vertices within the box, and only on a polygon.
@(private = "file")
validate_polygon :: proc(is_poly: bool, outline_points: Maybe([]Vertex)) -> Op_Rejection {
	points, carried := outline_points.?
	if !is_poly {
		return .invalid_polygon if carried else .none
	}

	if len(points) < MIN_POLYGON_POINTS || len(points) > MAX_POLYGON_POINTS {
		return .invalid_polygon
	}

	for vertex in points {
		if !in_unit_range(vertex.x) || !in_unit_range(vertex.y) {
			return .invalid_polygon
		}
	}

	return .none
}

@(private = "file")
validate_line :: proc(chamber: ^Chamber, line: Line_Props) -> Op_Rejection {
	if len(line.points) != 2 || !(line.width > 0) {
		return .invalid_line
	}

	for end in line.points {
		attached, is_attached := end.(Attached_End)
		if !is_attached {
			continue
		}

		object, live := chamber.objects[attached.object]
		if !live || object.kind == .line {
			return .invalid_attachment
		}
	}

	return .none
}

@(private = "file")
in_unit_range :: proc(t: f64) -> bool {
	return t >= 0 && t <= 1
}

@(private = "file")
validate_image_file :: proc(chambers: ^Chambers, chamber_id: string, file: string) -> Op_Rejection {
	source, outcome := load_image(chambers, chamber_id, file)

	switch outcome {
	case .found:
		release_image(chambers, source)
		return .none

	case .missing:
		return .unknown_image

	case .failed:
		return .storage_failed
	}

	return .storage_failed
}

@(private = "file")
is_live_room :: proc(chamber: ^Chamber, id: string) -> bool {
	object, live := chamber.objects[id]

	return live && object.kind == .room
}

@(private = "file")
valid_size :: proc(object: Object) -> bool {
	if object.kind == .line || is_point(object) {
		return object.w == 0 && object.h == 0
	}

	return object.w > 0 && object.h > 0
}

@(private = "file")
is_point :: proc(object: Object) -> bool {
	poi, is_poi := object.props.(Poi_Props)

	return is_poi && poi.shape == .point
}

@(private = "file")
add_object :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op) -> (seq: Maybe(i64), rejection: Op_Rejection) {
	object, carried := op.object.?
	if !carried {
		return nil, .invalid_payload
	}

	if object.id in chamber.objects {
		return nil, .duplicate_id
	}

	if len(chamber.objects) >= chambers.quotas.objects_per_chamber {
		return nil, .object_quota_exceeded
	}

	if op.assign_z {
		object.z = next_z(chamber)
	}

	if rejection = validate_placed_object(chambers, chamber, object, true); rejection != .none {
		return nil, rejection
	}

	stored := clone_object(object, chambers.allocator)
	place_object(chamber, stored)

	applied := op
	applied.object = stored
	applied.assign_z = false

	return record_op(chambers, chamber, client, applied, Projection_Change{upserted = {stored}}), .none
}

@(private = "file")
update_object :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op) -> (seq: Maybe(i64), rejection: Op_Rejection) {
	patch, carried := op.patch.?
	if !carried {
		return nil, .invalid_payload
	}

	current, found := chamber.objects[op.id]
	if !found {
		return nil, .none
	}

	if op.kind != current.kind {
		return nil, .kind_mismatch
	}

	if patch.named_immutable != {} {
		return nil, .immutable_field
	}

	if _, reparented := patch.parent.?; reparented && (patch.x == nil || patch.y == nil) {
		return nil, .parent_without_coordinates
	}

	candidate := patched_object(current, patch)
	if rejection = validate_placed_object(chambers, chamber, candidate, patch.props != nil); rejection != .none {
		return nil, rejection
	}

	stored := clone_object(candidate, chambers.allocator)
	drop_object(chambers, chamber, current)
	place_object(chamber, stored)

	return record_op(chambers, chamber, client, op, Projection_Change{upserted = {stored}}), .none
}

@(private = "file")
delete_object :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op) -> (seq: Maybe(i64), rejection: Op_Rejection) {
	current, found := chamber.objects[op.id]
	if !found {
		return nil, .none
	}

	effects := release_object(chambers, chamber, current)

	upserted := make([]Object, len(effects), context.temp_allocator)
	for effect, index in effects {
		upserted[index] = chamber.objects[effect.id]
	}

	drop_object(chambers, chamber, current)

	return record_op(chambers, chamber, client, op, Projection_Change{upserted = upserted, removed = {op.id}}, effects), .none
}

// Unparents a deleted room's children to world coordinates ([ROOM-6]) and frees the line ends
// attached to the deleted object at its world center ([LINE-4]), returning one effect per changed
// object, ordered by id.
@(private = "file")
release_object :: proc(chambers: ^Chambers, chamber: ^Chamber, deleted: Object) -> []Effect {
	effects := make([dynamic]Effect, context.temp_allocator)
	center := world_center(chamber, deleted)

	for _, object in chamber.objects {
		if deleted.kind == .room && object.parent == deleted.id {
			patch := Object_Patch{parent = "", x = deleted.x + object.x, y = deleted.y + object.y}
			append(&effects, Effect{object.id, patch})
			continue
		}

		if line, is_line := object.props.(Line_Props); is_line {
			if freed, attached := freed_line(line, object, deleted.id, center); attached {
				append(&effects, Effect{object.id, Object_Patch{props = freed}})
			}
		}
	}

	return apply_effects(chambers, chamber, effects[:])
}

// Applies each effect to the object it names, in id order, so the effects carry the props as stored.
@(private = "file")
apply_effects :: proc(chambers: ^Chambers, chamber: ^Chamber, effects: []Effect) -> []Effect {
	slice.sort_by(effects, proc(a, b: Effect) -> bool {
		return a.id < b.id
	})

	for &effect in effects {
		current := chamber.objects[effect.id]
		stored := clone_object(patched_object(current, effect.patch), chambers.allocator)
		drop_object(chambers, chamber, current)
		place_object(chamber, stored)

		effect.id = stored.id
		if effect.patch.props != nil {
			effect.patch.props = stored.props
		}
	}

	return effects
}

@(private = "file")
freed_line :: proc(line: Line_Props, object: Object, deleted_id: string, center: [2]f64) -> (freed: Line_Props, attached: bool) {
	freed = line
	freed.points = slice.clone(line.points, context.temp_allocator)

	for &end in freed.points {
		if anchor, is_attached := end.(Attached_End); !is_attached || anchor.object != deleted_id {
			continue
		}

		end = Free_End{center.x - object.x, center.y - object.y}
		attached = true
	}

	return freed, attached
}

// A child's anchor is relative to its room's ([OBJ-2b]).
@(private = "file")
world_center :: proc(chamber: ^Chamber, object: Object) -> [2]f64 {
	center := [2]f64{object.x + object.w / 2, object.y + object.h / 2}

	if room, parented := chamber.objects[object.parent]; parented && object.parent != "" {
		center += {room.x, room.y}
	}

	return center
}

@(private = "file")
clear_objects :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op) -> i64 {
	for _, object in chamber.objects {
		free_object(object, chambers.allocator)
	}

	clear(&chamber.objects)
	chamber.object_bytes = 0

	return record_op(chambers, chamber, client, op, Projection_Change{cleared = true})
}

@(private = "file")
update_meta :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op) -> (seq: Maybe(i64), rejection: Op_Rejection) {
	patch, carried := op.meta.?
	if !carried {
		return nil, .invalid_payload
	}

	name: string
	if listed, has_name := patch.name.?; has_name {
		trimmed, name_ok := trimmed_within(listed, MAX_CHAMBER_NAME_LENGTH)
		if !name_ok {
			return nil, .invalid_name
		}

		name = trimmed
	}

	if period, has_period := patch.grid_period.?; has_period && !(period > 0) {
		return nil, .invalid_grid_period
	}

	applied := op
	applied.meta = Meta_Patch{grid_period = patch.grid_period}

	if patch.name != nil {
		delete(chamber.meta.name, chambers.allocator)
		chamber.meta.name = strings.clone(name, chambers.allocator)
		applied.meta = Meta_Patch{chamber.meta.name, patch.grid_period}
	}

	if period, has_period := patch.grid_period.?; has_period {
		chamber.meta.grid_period = period
	}

	return record_op(chambers, chamber, client, applied, Projection_Change{meta = chamber.meta}), .none
}

@(private = "file")
next_z :: proc(chamber: ^Chamber) -> int {
	if len(chamber.objects) == 0 {
		return 1
	}

	highest := min(int)
	for _, object in chamber.objects {
		highest = max(highest, object.z)
	}

	return highest + 1
}

@(private = "file")
record_op :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op, change: Projection_Change, effects: []Effect = nil) -> i64 {
	chamber.seq += 1
	applied := Op_Applied{chamber.seq, client.client_id, op, effects}

	now := chambers.residency.clock()
	remember_applied(&chamber.recent_ops, Applied_Op_Id{client.client_id, op.op_id, chamber.seq, now}, now, chambers.allocator)
	chambers.storage.append_op(chambers.storage.user_data, chamber.id, applied, change)
	broadcast_except(chamber, nil, applied)

	return chamber.seq
}
