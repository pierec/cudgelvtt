package core

import "core:strings"

Op_Type :: enum {
	add,
	update,
	delete,
	clear,
	meta,
}

Meta_Patch :: struct {
	name: string,
}

// Only the fields of the op's type are set; `assign_z` marks an `add` whose object came without
// a `z` ([OBJ-4]).
Op :: struct {
	op_id:    string,
	type:     Op_Type,
	object:   Maybe(Object),
	id:       string,
	patch:    Maybe(Object_Patch),
	meta:     Maybe(Meta_Patch),
	assign_z: bool,
}

Op_Applied :: struct {
	seq:       i64,
	client_id: string,
	op:        Op,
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
	immutable_field,
	invalid_size,
	parent_not_room,
}

// A nil seq is a no-op ([OPS-5]): the op names an object that does not exist. A retried op
// answers the seq it took when it applied ([OPS-8]).
submit_op :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op) -> (seq: Maybe(i64), rejection: Op_Rejection) {
	if original, retried := applied_seq(&chamber.applied_ops, client.client_id, op.op_id); retried {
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
	if kind, has_props := props_kind(object.props); !has_props || kind != object.kind {
		return .invalid_payload
	}

	if !valid_size(object) {
		return .invalid_size
	}

	return .none
}

@(private = "file")
validate_placed_object :: proc(chamber: ^Chamber, object: Object) -> Op_Rejection {
	if rejection := validate_object(object); rejection != .none {
		return rejection
	}

	if object.parent != "" && !is_live_room(chamber, object.parent) {
		return .parent_not_room
	}

	return .none
}

@(private = "file")
is_live_room :: proc(chamber: ^Chamber, id: string) -> bool {
	object, live := chamber.objects[id]

	return live && object.kind == .room
}

@(private = "file")
valid_size :: proc(object: Object) -> bool {
	if object.kind == .corridor {
		return object.w == 0 && object.h == 0
	}

	return object.w > 0 && object.h > 0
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

	if op.assign_z {
		object.z = next_z(chamber)
	}

	if rejection = validate_placed_object(chamber, object); rejection != .none {
		return nil, rejection
	}

	stored := clone_object(object, chambers.allocator)
	chamber.objects[stored.id] = stored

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

	if patch.named_immutable != {} {
		return nil, .immutable_field
	}

	candidate := patched_object(current, patch)
	if rejection = validate_placed_object(chamber, candidate); rejection != .none {
		return nil, rejection
	}

	stored := clone_object(candidate, chambers.allocator)
	delete_key(&chamber.objects, op.id)
	free_object(current, chambers.allocator)
	chamber.objects[stored.id] = stored

	return record_op(chambers, chamber, client, op, Projection_Change{upserted = {stored}}), .none
}

@(private = "file")
delete_object :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op) -> (seq: Maybe(i64), rejection: Op_Rejection) {
	current, found := chamber.objects[op.id]
	if !found {
		return nil, .none
	}

	delete_key(&chamber.objects, op.id)
	free_object(current, chambers.allocator)

	return record_op(chambers, chamber, client, op, Projection_Change{removed = {op.id}}), .none
}

@(private = "file")
clear_objects :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op) -> i64 {
	for _, object in chamber.objects {
		free_object(object, chambers.allocator)
	}

	clear(&chamber.objects)

	return record_op(chambers, chamber, client, op, Projection_Change{cleared = true})
}

@(private = "file")
update_meta :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op) -> (seq: Maybe(i64), rejection: Op_Rejection) {
	patch, carried := op.meta.?
	if !carried {
		return nil, .invalid_payload
	}

	name, name_ok := trimmed_within(patch.name, MAX_CHAMBER_NAME_LENGTH)
	if !name_ok {
		return nil, .invalid_name
	}

	delete(chamber.meta.name, chambers.allocator)
	chamber.meta.name = strings.clone(name, chambers.allocator)

	applied := op
	applied.meta = Meta_Patch{chamber.meta.name}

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
record_op :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op, change: Projection_Change) -> i64 {
	chamber.seq += 1
	applied := Op_Applied{chamber.seq, client.client_id, op}

	remember_applied(&chamber.applied_ops, Applied_Op_Id{client.client_id, op.op_id, chamber.seq}, chambers.op_log_retain, chambers.allocator)
	chambers.storage.append_op(chambers.storage.user_data, chamber.id, applied, change)
	broadcast_except(chamber, nil, applied)

	return chamber.seq
}
