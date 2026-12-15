package core

import "base:runtime"
import "core:slice"
import "core:strings"
import "core:time"

Op_Type :: enum {
	add,
	update,
	delete,
	meta,
	batch,
	revert,
}

// A listed scale holds the scale to set, or nil to clear it ([SCALE-3]).
Meta_Patch :: struct {
	name:         Maybe(string),
	skull:        Maybe(bool),
	square_scale: Maybe(Maybe(Scale)),
	hex_scale:    Maybe(Maybe(Scale)),
}

// Only the fields of the op's type are set; `kind` is set on an `update`, naming the kind of the
// object it patches ([OPS-3c]). `assign_z` marks an `add` whose object came without a `z` ([OBJ-4]).
// A `batch` holds its ops in `ops` ([OPS-12]), which carry no `op_id`. `effects` and `deleted` are
// set only on an applied delete: the line conversions and frame releases it made and the children
// it removed ([SYNC-11b], [ROOM-6d], [LINE-4b], [FRAME-7b]). A `revert` names the seq of the op it
// reverts in `reverted_seq`, and once applied holds what it did in `ops` ([OPS-16], [SYNC-3c]).
Op :: struct {
	op_id:        string,
	type:         Op_Type,
	object:       Maybe(Object),
	id:           string,
	kind:         Object_Kind,
	patch:        Maybe(Object_Patch),
	meta:         Maybe(Meta_Patch),
	assign_z:     bool,
	ops:          []Op,
	effects:      []Effect,
	deleted:      []string,
	reverted_seq: i64,
}

// Effects are the changes a delete makes to other objects: line conversions ([LINE-4b]), then a
// deleted frame's releases ([FRAME-7b]).
Op_Applied :: struct {
	seq:       i64,
	client_id: string,
	op:        Op,
	effects:   []Effect,
}

Effect :: struct {
	id:     string,
	change: Effect_Change,
}

// A line conversion, or a frame's release as the patch it makes ([FRAME-7b]).
Effect_Change :: union {
	Line_Conversion,
	Object_Patch,
}

// A line's two ends after a delete freed one or both of them; its other props stay as they were
// ([LINE-4b], [LINE-4d]).
Line_Conversion :: struct {
	points: []Line_End,
}

// What an applied op leaves in the chamber's state, so storage writes it without re-deriving it.
Projection_Change :: struct {
	meta:     Maybe(Chamber_Meta),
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
	parent_not_container,
	invalid_attachment,
	invalid_line,
	invalid_polygon,
	invalid_parent,
	rotation_not_allowed,
	parent_without_coordinates,
	unknown_image,
	object_quota_exceeded,
	state_quota_exceeded,
	event_too_large,
	revert_superseded,
	revert_expired,
	storage_failed,
}

// Takes the chamber's lock itself, loading the chamber on a miss, so the caller must not hold
// the chamber. `applied` is true only when the op took a new seq in this call: a recent retry
// answering its original seq ([OPS-8]) and a skipped no-op ([OPS-5]) are not applied, nor is
// any rejection.
submit_op :: proc(chambers: ^Chambers, chamber_id: string, client: Client, op: Op, age: time.Duration = 0) -> (seq: Maybe(i64), applied: bool, rejection: Op_Rejection) {
	chamber, loaded := hold_chamber(chambers, chamber_id)
	if !loaded {
		return nil, false, .storage_failed
	}

	defer release_chamber(chambers, chamber)

	return submit_op_locked(chambers, chamber, client, op, age)
}

// The caller holds the chamber. A nil seq is a no-op ([OPS-5]): the op names an object that does not exist. `age` is how long
// the op has been pending on its client ([OPS-8c]); an op pending too long is stale even if it
// already applied. A recent retry answers the seq it took when it applied ([OPS-8]).
@(private)
submit_op_locked :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op, age: time.Duration = 0) -> (seq: Maybe(i64), applied: bool, rejection: Op_Rejection) {
	if !valid_op_id(op.op_id) || age < 0 {
		return nil, false, .invalid_payload
	}

	// [OPS-19]: a carried z beyond the limit is judged before the stale and retry checks and
	// before any op of a batch is applied, as the parser once judged it.
	if !carried_z_valid(op) {
		return nil, false, .invalid_payload
	}

	if op.type == .batch {
		for member in op.ops {
			if !carried_z_valid(member) {
				return nil, false, .invalid_payload
			}
		}
	}

	if age > MAX_OP_AGE {
		return nil, false, .stale_op
	}

	if original, retried := recent_seq(&chamber.recent_ops, client.client_id, op.op_id, chambers.clock()); retried {
		return original, false, .none
	}

	switch op.type {
	case .add, .update, .delete:
		return submit_object_op(chambers, chamber, client, op)

	case .meta:
		return update_meta(chambers, chamber, client, op)

	case .batch:
		return submit_batch(chambers, chamber, client, op)

	case .revert:
		return submit_revert(chambers, chamber, client, op)
	}

	return nil, false, .invalid_payload
}

// Whether the z one op carries is within ±Z_LIMIT ([OPS-19]): an add's object, unless its z is
// assigned, and an update's patch, when it lists one. A stored z is never judged, and other op
// types carry none. This is the one site that judges a carried z, before anything applies; a
// batch's members are judged one level down by the caller, never recursively, so a nested batch
// is left for submit_batch to refuse.
@(private = "file")
carried_z_valid :: proc(op: Op) -> bool {
	#partial switch op.type {
	case .add:
		if op.assign_z {
			return true
		}

		object, carried := op.object.?
		return !carried || valid_z(object.z)

	case .update:
		patch, carried := op.patch.?
		if !carried {
			return true
		}

		if z, listed := patch.z.?; listed {
			return valid_z(z)
		}

		return true
	}

	return true
}

// The ops a batch may hold ([OPS-12f]).
BATCHED_OP_TYPES :: bit_set[Op_Type]{.add, .update, .delete}

// The objects touched by the ops being applied, each as it was before its first touch, so a
// rejected batch can be put back ([OPS-12c]), the projection change read off the touched objects,
// and the op's revert record kept ([MEM-1m]). Everything it holds lives in the temp allocator.
@(private)
Touched :: struct {
	ids:   [dynamic]string,
	prior: map[string]Maybe(Object),
}

@(private)
make_touched :: proc() -> Touched {
	return Touched{make([dynamic]string, context.temp_allocator), make(map[string]Maybe(Object), context.temp_allocator)}
}

@(private)
touch :: proc(touched: ^Touched, chamber: ^Chamber, id: string) {
	if id in touched.prior {
		return
	}

	prior: Maybe(Object)
	if object, live := chamber.objects[id]; live {
		prior = clone_object(object, context.temp_allocator)
	}

	key := strings.clone(id, context.temp_allocator)
	touched.prior[key] = prior
	append(&touched.ids, key)
}

@(private)
roll_back :: proc(chambers: ^Chambers, chamber: ^Chamber, touched: Touched) {
	for id in touched.ids {
		if current, live := chamber.objects[id]; live {
			drop_object(chambers, chamber, current)
		}

		if prior, existed := touched.prior[id].?; existed {
			place_object(chambers, chamber, clone_object(prior, chambers.allocator))
		}
	}
}

// Borrows the live objects, so it is recorded before anything else changes the chamber.
@(private = "file")
touched_change :: proc(chamber: ^Chamber, touched: Touched) -> Projection_Change {
	upserted := make([dynamic]Object, context.temp_allocator)
	removed := make([dynamic]string, context.temp_allocator)

	for id in touched.ids {
		if object, live := chamber.objects[id]; live {
			append(&upserted, object)
		} else if touched.prior[id] != nil {
			append(&removed, id)
		}
	}

	return Projection_Change{upserted = upserted[:], removed = removed[:]}
}

@(private = "file")
submit_object_op :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op) -> (seq: Maybe(i64), applied: bool, rejection: Op_Rejection) {
	touched := make_touched()
	bytes_before := chamber.object_bytes

	applied_op, effects, skipped, rejected := apply_object_op(chambers, chamber, op, &touched)
	if rejected == .none {
		rejected = state_quota_rejection(chambers, chamber, bytes_before)
	}

	if rejected != .none {
		roll_back(chambers, chamber, touched)
		return nil, false, rejected
	}

	if skipped {
		return nil, false, .none
	}

	event, too_large := rendered_op_event(chambers, chamber, client, applied_op, effects)
	if too_large != .none {
		roll_back(chambers, chamber, touched)
		return nil, false, too_large
	}

	return commit_object_op(chambers, chamber, &event, touched), true, .none
}

// Applies the ops in order, each against the state the ones before it left ([OPS-12b]); a rejected
// op puts every touched object back ([OPS-12c]), and an op on an unknown id is left out ([OPS-12d]).
// The state quota judges the batch once, after its last op ([MEM-1j]).
@(private = "file")
submit_batch :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op) -> (seq: Maybe(i64), applied: bool, rejection: Op_Rejection) {
	if len(op.ops) == 0 {
		return nil, false, .invalid_payload
	}

	for batched in op.ops {
		if batched.type not_in BATCHED_OP_TYPES {
			return nil, false, .invalid_payload
		}
	}

	touched := make_touched()
	bytes_before := chamber.object_bytes
	applied_ops := make([dynamic]Op, 0, len(op.ops), context.temp_allocator)

	for batched in op.ops {
		applied_op, effects, skipped, rejected := apply_object_op(chambers, chamber, batched, &touched)
		if rejected != .none {
			roll_back(chambers, chamber, touched)
			return nil, false, rejected
		}

		if !skipped {
			append(&applied_ops, batch_entry(applied_op, effects))
		}
	}

	if rejected := state_quota_rejection(chambers, chamber, bytes_before); rejected != .none {
		roll_back(chambers, chamber, touched)
		return nil, false, rejected
	}

	if len(applied_ops) == 0 {
		return nil, false, .none
	}

	batch := op
	batch.ops = applied_ops[:]

	event, too_large := rendered_op_event(chambers, chamber, client, batch, nil)
	if too_large != .none {
		roll_back(chambers, chamber, touched)
		return nil, false, too_large
	}

	return commit_object_op(chambers, chamber, &event, touched), true, .none
}

// A later op in the batch may replace or drop the objects an earlier one stored, so its applied
// form keeps its own copies.
@(private)
batch_entry :: proc(applied: Op, effects: []Effect) -> Op {
	entry := applied
	entry.op_id = ""

	if object, carried := applied.object.?; carried {
		entry.object = clone_object(object, context.temp_allocator)
	}

	if applied.type == .delete {
		entry.effects = make([]Effect, len(effects), context.temp_allocator)
		for effect, index in effects {
			entry.effects[index] = clone_effect(effect, context.temp_allocator)
		}

		entry.deleted = make([]string, len(applied.deleted), context.temp_allocator)
		for id, index in applied.deleted {
			entry.deleted[index] = strings.clone(id, context.temp_allocator)
		}
	}

	return entry
}

@(private = "file")
clone_effect :: proc(effect: Effect, allocator: runtime.Allocator) -> Effect {
	cloned := Effect{id = strings.clone(effect.id, allocator)}

	switch change in effect.change {
	case Line_Conversion:
		cloned.change = Line_Conversion{clone_line_ends(change.points, allocator)}

	case Object_Patch:
		cloned.change = clone_patch(change, allocator)
	}

	return cloned
}

@(private = "file")
apply_object_op :: proc(chambers: ^Chambers, chamber: ^Chamber, op: Op, touched: ^Touched) -> (applied: Op, effects: []Effect, skipped: bool, rejection: Op_Rejection) {
	#partial switch op.type {
	case .add:
		applied, rejection = add_object(chambers, chamber, op, touched)
		return applied, nil, false, rejection

	case .update:
		return update_object(chambers, chamber, op, touched)

	case .delete:
		return delete_object(chambers, chamber, op, touched)
	}

	return {}, nil, false, .invalid_payload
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
@(private)
validate_placed_object :: proc(chambers: ^Chambers, chamber: ^Chamber, object: Object, props_replaced: bool) -> Op_Rejection {
	if rejection := validate_object(object); rejection != .none {
		return rejection
	}

	if rejection := validate_structural_placement(object); rejection != .none {
		return rejection
	}

	if rejection := validate_parent(chamber, object); rejection != .none {
		return rejection
	}

	if props_replaced && !object_text_is_clean(object) {
		return .invalid_payload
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

	case Hex_Props:
		if props_replaced && !valid_color(props.color) {
			return .invalid_payload
		}

	case Frame_Props:
		if props_replaced && !(valid_color(props.color) && valid_scale(props.square_scale) && valid_scale(props.hex_scale)) {
			return .invalid_payload
		}
	}

	return .none
}

// [SCALE-6]: a frame's scales are checked and stored with their units trimmed.
@(private = "file")
with_trimmed_scales :: proc(props: Props) -> Props {
	frame, is_frame := props.(Frame_Props)
	if !is_frame {
		return props
	}

	frame.square_scale = trimmed_scale(frame.square_scale)
	frame.hex_scale = trimmed_scale(frame.hex_scale)

	return frame
}

// Rooms and hexes may belong to a frame; only ordinary objects may belong to any container.
// A frame has no parent ([ROOM-1], [OPS-14], [OPS-15]).
@(private = "file")
validate_parent :: proc(chamber: ^Chamber, object: Object) -> Op_Rejection {
	if object.parent == "" {
		return .none
	}

	if object.kind == .frame {
		return .invalid_parent
	}

	parent, live := chamber.objects[object.parent]
	if !live || parent.kind not_in CONTAINER_KINDS {
		return .parent_not_container
	}

	if object.kind in FILLED_CONTAINER_KINDS && parent.kind in FILLED_CONTAINER_KINDS {
		return .invalid_parent
	}

	return .none
}

@(private = "file")
CONTAINER_KINDS :: bit_set[Object_Kind]{.room, .hex, .frame}

@(private = "file")
FILLED_CONTAINER_KINDS :: bit_set[Object_Kind]{.room, .hex}

// [OPS-18]: a note's text and any label may hold tabs and line feeds but no other control character.
@(private = "file")
object_text_is_clean :: proc(object: Object) -> bool {
	switch props in object.props {
	case Room_Props:
		return !has_control_character(props.label, true)
	case Poi_Props:
		return !has_control_character(props.label, true)
	case Line_Props:
		return !has_control_character(props.label, true)
	case Image_Props:
		return !has_control_character(props.label, true)
	case Hex_Props:
		return !has_control_character(props.label, true)
	case Frame_Props:
		return !has_control_character(props.label, true)
	case Note_Props:
		return !has_control_character(props.text, true)
	}

	return true
}

// U+0000 to U+001F, U+007F to U+009F, and the line and paragraph separators U+2028 and U+2029
// ([OPS-18], [CHAM-1k]); `multiline` lets tab and line feed through.
has_control_character :: proc(text: string, multiline: bool) -> bool {
	for character in text {
		if multiline && (character == '\t' || character == '\n') {
			continue
		}

		switch character {
		case 0x00 ..= 0x1F, 0x7F ..= 0x9F, 0x2028, 0x2029:
			return true
		}
	}

	return false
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
	if object.kind in STRUCTURAL_KINDS && object.rot != 0 {
		return .rotation_not_allowed
	}

	return .none
}

// The kinds that never rotate ([OBJ-5b]).
@(private = "file")
STRUCTURAL_KINDS :: bit_set[Object_Kind]{.room, .hex, .frame, .line, .poi}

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
	if len(line.points) != 2 || len(line.bends) > MAX_LINE_BENDS {
		return .invalid_line
	}

	if _, unrepeated := decoration_set(line.decorations); !unrepeated {
		return .invalid_payload
	}

	for end in line.points {
		attached, is_attached := end.(Attached_End)
		if !is_attached {
			continue
		}

		object, live := chamber.objects[attached.object]
		if !live || object.kind == .line || object.kind == .frame {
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

HEX_RATIO :: 0.8660254037844386 // sqrt(3) / 2

@(private = "file")
valid_size :: proc(object: Object) -> bool {
	if object.kind == .line || is_point(object) {
		return object.w == 0 && object.h == 0
	}

	if !(object.w > 0 && object.h > 0) {
		return false
	}

	if hex, is_hex := object.props.(Hex_Props); is_hex {
		ratio := object.h / object.w if hex.orientation == .flat else object.w / object.h
		return abs(ratio - HEX_RATIO) <= 1e-9
	}

	return true
}

@(private = "file")
is_point :: proc(object: Object) -> bool {
	poi, is_poi := object.props.(Poi_Props)

	return is_poi && poi.shape == .point
}

@(private = "file")
add_object :: proc(chambers: ^Chambers, chamber: ^Chamber, op: Op, touched: ^Touched) -> (applied: Op, rejection: Op_Rejection) {
	object, carried := op.object.?
	if !carried {
		return {}, .invalid_payload
	}

	if !valid_object_id(object.id) {
		return {}, .invalid_payload
	}

	if object.id in chamber.objects {
		return {}, .duplicate_id
	}

	if rejection = object_quota_rejection(chambers, chamber); rejection != .none {
		return {}, rejection
	}

	if op.assign_z {
		object.z = next_z(chamber)
	}

	object.props = with_trimmed_scales(object.props)
	if rejection = validate_placed_object(chambers, chamber, object, true); rejection != .none {
		return {}, rejection
	}

	touch(touched, chamber, object.id)
	stored := clone_object(object, chambers.allocator)
	place_object(chambers, chamber, stored)

	applied = op
	applied.object = stored
	applied.assign_z = false

	return applied, .none
}

@(private = "file")
update_object :: proc(chambers: ^Chambers, chamber: ^Chamber, op: Op, touched: ^Touched) -> (applied: Op, effects: []Effect, skipped: bool, rejection: Op_Rejection) {
	patch, carried := op.patch.?
	if !carried {
		return {}, nil, false, .invalid_payload
	}

	current, found := chamber.objects[op.id]
	if !found {
		return {}, nil, true, .none
	}

	if op.kind != current.kind {
		return {}, nil, false, .kind_mismatch
	}

	if patch.named_immutable != {} {
		return {}, nil, false, .immutable_field
	}

	if _, reparented := patch.parent.?; reparented && (patch.x == nil || patch.y == nil) {
		return {}, nil, false, .parent_without_coordinates
	}

	patch.props = with_trimmed_scales(patch.props)
	candidate := patched_object(current, patch)
	if rejection = validate_placed_object(chambers, chamber, candidate, patch.props != nil); rejection != .none {
		return {}, nil, false, rejection
	}

	touch(touched, chamber, op.id)
	stored := clone_object(candidate, chambers.allocator)
	drop_object(chambers, chamber, current)
	place_object(chambers, chamber, stored)

	return applied_update(op, patch), nil, false, .none
}

@(private)
delete_object :: proc(chambers: ^Chambers, chamber: ^Chamber, op: Op, touched: ^Touched) -> (applied: Op, effects: []Effect, skipped: bool, rejection: Op_Rejection) {
	current, found := chamber.objects[op.id]
	if !found {
		return {}, nil, true, .none
	}

	touch(touched, chamber, op.id)
	children := deleted_children(chamber, current)
	effects = release_object(chambers, chamber, current, children, touched)
	if current.kind == .frame {
		effects = release_frame_children(chambers, chamber, current, effects, touched)
	}

	for id in children {
		child := chamber.objects[id]
		touch(touched, chamber, id)
		drop_object(chambers, chamber, child)
	}

	drop_object(chambers, chamber, current)

	applied = op
	applied.deleted = children

	return applied, effects, false, .none
}

// A room or hex takes its direct children ([ROOM-6c]), none of which can be containers.
@(private = "file")
deleted_children :: proc(chamber: ^Chamber, deleted: Object) -> []string {
	if deleted.kind not_in FILLED_CONTAINER_KINDS {
		return nil
	}

	held := chamber.children[deleted.id]
	children := make([dynamic]string, 0, len(held), context.temp_allocator)
	for id in held {
		append(&children, strings.clone(id, context.temp_allocator))
	}

	slice.sort(children[:])

	return children[:]
}

// Frees line ends attached to the deleted object or any child going with it, at that object's last
// world center ([LINE-4], [LINE-4c]), except on lines this delete removes ([LINE-4e]). The returned
// conversions are ordered by id.
@(private = "file")
release_object :: proc(chambers: ^Chambers, chamber: ^Chamber, deleted: Object, children: []string, touched: ^Touched) -> []Effect {
	going := make(Going_Centers, len(children) + 1, context.temp_allocator)
	going[deleted.id] = world_center(chamber, deleted)

	for id in children {
		going[id] = world_center(chamber, chamber.objects[id])
	}

	staying_lines := make(Id_Set, context.temp_allocator)
	for id in going {
		attached := chamber.attached_lines[id]
		for line_id in attached {
			if line_id not_in going {
				staying_lines[line_id] = {}
			}
		}
	}

	effects := make([dynamic]Effect, 0, len(staying_lines), context.temp_allocator)
	for line_id in staying_lines {
		object := chamber.objects[line_id]
		if points, attached := freed_ends(object.props.(Line_Props), world_anchor(chamber, object), going); attached {
			append(&effects, Effect{object.id, Line_Conversion{points}})
		}
	}

	return apply_effects(chambers, chamber, effects[:], touched)
}

// A deleted frame's direct children become world-parented where they stand, after the line
// conversions, in id order ([FRAME-7], [FRAME-7b]). No line attaches to a frame ([LINE-2]), so no
// release names an object a conversion already patched.
@(private = "file")
release_frame_children :: proc(chambers: ^Chambers, chamber: ^Chamber, frame: Object, conversions: []Effect, touched: ^Touched) -> []Effect {
	held := chamber.children[frame.id]
	releases := make([dynamic]Effect, 0, len(held), context.temp_allocator)
	for id in held {
		anchor := world_anchor(chamber, chamber.objects[id])
		append(&releases, Effect{strings.clone(id, context.temp_allocator), Object_Patch{parent = "", x = anchor.x, y = anchor.y}})
	}

	released := apply_effects(chambers, chamber, releases[:], touched)

	effects := make([dynamic]Effect, 0, len(conversions) + len(released), context.temp_allocator)
	append(&effects, ..conversions)
	append(&effects, ..released)

	return effects[:]
}

// The objects going away in this delete, each with the center its attached line ends last saw.
@(private = "file")
Going_Centers :: map[string][2]f64

// Applies each effect to the object it names, in id order. The effects then borrow the ids and
// ends as stored, since the objects they were computed from are gone.
@(private = "file")
apply_effects :: proc(chambers: ^Chambers, chamber: ^Chamber, effects: []Effect, touched: ^Touched) -> []Effect {
	slice.sort_by(effects, proc(a, b: Effect) -> bool {
		return a.id < b.id
	})

	for &effect in effects {
		touch(touched, chamber, effect.id)
		current := chamber.objects[effect.id]
		stored := clone_object(effected_object(current, effect.change), chambers.allocator)
		drop_object(chambers, chamber, current)
		place_object(chambers, chamber, stored)

		effect.id = stored.id
		if _, converted := effect.change.(Line_Conversion); converted {
			effect.change = Line_Conversion{stored.props.(Line_Props).points}
		}
	}

	return effects
}

@(private = "file")
effected_object :: proc(object: Object, change: Effect_Change) -> Object {
	switch typed in change {
	case Line_Conversion:
		line := object.props.(Line_Props)
		line.points = typed.points

		converted := object
		converted.props = line
		return converted

	case Object_Patch:
		return patched_object(object, typed)
	}

	return object
}

// The update as it applied, its props in the order the object stores them ([OBJ-14e]); a later op in
// a batch may drop the stored object, so the props are copied.
@(private = "file")
applied_update :: proc(op: Op, patch: Object_Patch) -> Op {
	if patch.props == nil {
		return op
	}

	applied := op
	applied.patch = clone_patch(patch, context.temp_allocator)

	return applied
}

// The line's ends with each one attached to a going object freed at its center.
@(private = "file")
freed_ends :: proc(line: Line_Props, anchor: [2]f64, going: Going_Centers) -> (points: []Line_End, attached: bool) {
	points = slice.clone(line.points, context.temp_allocator)

	for &end in points {
		attachment, is_attached := end.(Attached_End)
		if !is_attached {
			continue
		}

		if center, leaving := going[attachment.object]; leaving {
			end = Free_End{center.x - anchor.x, center.y - anchor.y}
			attached = true
		}
	}

	return points, attached
}

@(private = "file")
world_center :: proc(chamber: ^Chamber, object: Object) -> [2]f64 {
	return world_anchor(chamber, object) + {object.w / 2, object.h / 2}
}

// A child's anchor is relative to its parent's, and an object in a framed room is two levels deep
// ([OBJ-2b]); the hierarchy goes no deeper ([ROOM-1]).
@(private = "file")
world_anchor :: proc(chamber: ^Chamber, object: Object) -> [2]f64 {
	anchor := [2]f64{object.x, object.y}

	parent_id := object.parent
	for _ in 0 ..< 2 {
		if parent_id == "" {
			break
		}

		parent, parented := chamber.objects[parent_id]
		if !parented {
			break
		}

		anchor += {parent.x, parent.y}
		parent_id = parent.parent
	}

	return anchor
}

@(private = "file")
update_meta :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op) -> (seq: Maybe(i64), applied: bool, rejection: Op_Rejection) {
	patch, carried := op.meta.?
	if !carried {
		return nil, false, .invalid_payload
	}

	meta := Meta_Patch{skull = patch.skull}
	if listed, has_name := patch.name.?; has_name {
		trimmed, name_ok := trimmed_within(listed, MAX_CHAMBER_NAME_LENGTH)
		if !name_ok {
			return nil, false, .invalid_name
		}

		meta.name = trimmed
	}

	if scale, listed := patch.square_scale.?; listed {
		meta.square_scale = trimmed_scale(scale)
	}

	if scale, listed := patch.hex_scale.?; listed {
		meta.hex_scale = trimmed_scale(scale)
	}

	if !valid_scale(meta.square_scale.? or_else nil) || !valid_scale(meta.hex_scale.? or_else nil) {
		return nil, false, .invalid_payload
	}

	updated := op
	updated.meta = meta

	event, too_large := rendered_op_event(chambers, chamber, client, updated, nil)
	if too_large != .none {
		return nil, false, too_large
	}

	if name, renamed := meta.name.?; renamed {
		delete(chamber.meta.name, chambers.allocator)
		chamber.meta.name = strings.clone(name, chambers.allocator)
	}

	if skull, has_skull := patch.skull.?; has_skull {
		chamber.meta.skull = skull
	}

	if scale, listed := meta.square_scale.?; listed {
		replace_scale(&chamber.meta.square_scale, scale, chambers.allocator)
	}

	if scale, listed := meta.hex_scale.?; listed {
		replace_scale(&chamber.meta.hex_scale, scale, chambers.allocator)
	}

	return record_op(chambers, chamber, &event, Projection_Change{meta = chamber.meta}), true, .none
}

// An op's event is rendered before anything commits the op, whether or not anyone is subscribed,
// under the seq the op takes if it commits. An op whose event is too large to send is rejected
// ([SYNC-9c], [ARCH-14]), and the caller puts back what it changed.
@(private)
rendered_op_event :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op, effects: []Effect) -> (event: Broadcast, rejection: Op_Rejection) {
	event = Broadcast{event = Op_Applied{chamber.seq + 1, client.client_id, op, effects}}
	render_broadcast(chambers, &event)

	if rejection = event_size_rejection(chambers, op.type, event.bytes); rejection != .none {
		end_broadcast(chambers, &event)
	}

	return event, rejection
}

// Commits an op that changed objects, keeping its revert record ([MEM-1m]). Each touched object
// then reflects the op, or for an object a revert put back, the op `put_back` names ([OPS-16b]).
@(private)
commit_object_op :: proc(chambers: ^Chambers, chamber: ^Chamber, event: ^Broadcast, touched: Touched, put_back: map[string]i64 = nil) -> i64 {
	seq := record_op(chambers, chamber, event, touched_change(chamber, touched))
	keep_revert_record(chambers, &chamber.reverts, seq, touched, put_back)

	return seq
}

// Commits the op whose event rendered_op_event rendered: it takes its seq, goes to storage, and
// its event reaches every subscriber.
@(private = "file")
record_op :: proc(chambers: ^Chambers, chamber: ^Chamber, event: ^Broadcast, change: Projection_Change) -> i64 {
	defer end_broadcast(chambers, event)

	applied := event.event.(Op_Applied)
	chamber.seq = applied.seq

	now := chambers.clock()
	remember_applied(&chamber.recent_ops, Applied_Op_Id{applied.client_id, applied.op.op_id, applied.seq, now}, now, chambers.allocator)
	chambers.storage.append_op(chambers.storage.user_data, chamber.id, applied, now, change)
	deliver_except(chambers, chamber, nil, event)

	return applied.seq
}
