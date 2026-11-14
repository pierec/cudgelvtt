package web

import "../core"

// The [API-2] envelopes, one per op type, as sent in `op` events.
Op_Wire :: union {
	Add_Op_Wire,
	Update_Op_Wire,
	Delete_Op_Wire,
	Clear_Op_Wire,
	Meta_Op_Wire,
}

Add_Op_Wire :: struct {
	op_id:  string,
	type:   core.Op_Type,
	object: core.Object,
}

Update_Op_Wire :: struct {
	op_id: string,
	type:  core.Op_Type,
	id:    string,
	kind:  core.Object_Kind,
	patch: Object_Patch_Wire,
}

Delete_Op_Wire :: struct {
	op_id: string,
	type:  core.Op_Type,
	id:    string,
}

Clear_Op_Wire :: struct {
	op_id: string,
	type:  core.Op_Type,
}

Meta_Op_Wire :: struct {
	op_id: string,
	type:  core.Op_Type,
	patch: Meta_Patch_Wire,
}

// Only the fields a patch lists appear on the wire ([OPS-3]).
Meta_Patch_Wire :: struct {
	name:        Maybe(string) `json:",omitempty"`,
	grid_period: Maybe(f64) `json:",omitempty"`,
}

// Only the fields a patch lists appear on the wire ([OPS-3]).
Object_Patch_Wire :: struct {
	parent: Maybe(string) `json:",omitempty"`,
	x:      Maybe(f64) `json:",omitempty"`,
	y:      Maybe(f64) `json:",omitempty"`,
	w:      Maybe(f64) `json:",omitempty"`,
	h:      Maybe(f64) `json:",omitempty"`,
	rot:    Maybe(f64) `json:",omitempty"`,
	z:      Maybe(int) `json:",omitempty"`,
	props:  core.Props `json:",omitempty"`,
}

// A server-computed change to another object, carried on a delete event ([ROOM-6b], [LINE-4b]).
Effect_Wire :: struct {
	id:    string,
	patch: Object_Patch_Wire,
}

effects_wire :: proc(effects: []core.Effect, allocator := context.allocator) -> []Effect_Wire {
	wire := make([]Effect_Wire, len(effects), allocator)

	for effect, index in effects {
		wire[index] = Effect_Wire{effect.id, object_patch_wire(effect.patch)}
	}

	return wire
}

op_wire :: proc(op: core.Op) -> Op_Wire {
	switch op.type {
	case .add:
		return Add_Op_Wire{op.op_id, op.type, op.object.? or_else {}}

	case .update:
		patch := op.patch.? or_else {}
		return Update_Op_Wire{op.op_id, op.type, op.id, op.kind, object_patch_wire(patch)}

	case .delete:
		return Delete_Op_Wire{op.op_id, op.type, op.id}

	case .clear:
		return Clear_Op_Wire{op.op_id, op.type}

	case .meta:
		patch := op.meta.? or_else {}
		return Meta_Op_Wire{op.op_id, op.type, Meta_Patch_Wire{patch.name, patch.grid_period}}
	}

	return nil
}

@(private = "file")
object_patch_wire :: proc(patch: core.Object_Patch) -> Object_Patch_Wire {
	return Object_Patch_Wire{patch.parent, patch.x, patch.y, patch.w, patch.h, patch.rot, patch.z, patch.props}
}
