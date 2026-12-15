package web

import "base:runtime"

import "../core"

// The [API-2] envelopes, one per op type, as sent in `op` events.
Op_Wire :: union {
	Add_Op_Wire,
	Update_Op_Wire,
	Delete_Op_Wire,
	Meta_Op_Wire,
	Batch_Op_Wire,
	Revert_Op_Wire,
}

Add_Op_Wire :: struct {
	op_id:  string,
	type:   core.Op_Type,
	object: Object_Wire,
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

Meta_Op_Wire :: struct {
	op_id: string,
	type:  core.Op_Type,
	patch: Meta_Patch_Wire,
}

Batch_Op_Wire :: struct {
	op_id: string,
	type:  core.Op_Type,
	ops:   []Batched_Op_Wire,
}

// The revert as it was sent, plus what it applied, in a batch's form ([SYNC-3c]).
Revert_Op_Wire :: struct {
	op_id: string,
	type:  core.Op_Type,
	seq:   i64,
	ops:   []Batched_Op_Wire,
}

// An op within a batch or a revert: its plain envelope without `op_id`, and a delete with its own
// effects ([SYNC-11b]).
Batched_Op_Wire :: union {
	Batched_Add_Wire,
	Batched_Update_Wire,
	Batched_Delete_Wire,
}

Batched_Add_Wire :: struct {
	type:   core.Op_Type,
	object: Object_Wire,
}

Batched_Update_Wire :: struct {
	type:  core.Op_Type,
	id:    string,
	kind:  core.Object_Kind,
	patch: Object_Patch_Wire,
}

Batched_Delete_Wire :: struct {
	type:    core.Op_Type,
	id:      string,
	effects: []Effect_Wire,
	deleted: []string,
}

// Only the fields a patch lists appear on the wire ([OPS-3]); a cleared scale appears as `null` ([SCALE-3]).
Meta_Patch_Wire :: struct {
	name:         Maybe(string) `json:",omitempty"`,
	skull:        Maybe(bool) `json:",omitempty"`,
	square_scale: Maybe(Maybe(Scale_Wire)) `json:",omitempty"`,
	hex_scale:    Maybe(Maybe(Scale_Wire)) `json:",omitempty"`,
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
	props:  Props_Wire `json:",omitempty"`,
}

// A server-computed change to another object, carried on a delete event and told apart by its key: a line's ends after
// a conversion ([LINE-4b]) or a frame's child released to the world ([FRAME-7b]).
Effect_Wire :: union {
	Line_Conversion_Wire,
	Patch_Effect_Wire,
}

Line_Conversion_Wire :: struct {
	id:     string,
	points: []Line_End_Wire,
}

Patch_Effect_Wire :: struct {
	id:    string,
	patch: Object_Patch_Wire,
}

effects_wire :: proc(effects: []core.Effect, allocator := context.allocator) -> []Effect_Wire {
	wire := make([]Effect_Wire, len(effects), allocator)

	for effect, index in effects {
		switch change in effect.change {
		case core.Line_Conversion:
			wire[index] = Line_Conversion_Wire{effect.id, line_ends_wire(change.points, allocator)}

		case core.Object_Patch:
			wire[index] = Patch_Effect_Wire{effect.id, object_patch_wire(change, allocator)}
		}
	}

	return wire
}

// Frees what effects_wire allocated, the outer slice included.
delete_effects_wire :: proc(effects: []Effect_Wire, allocator: runtime.Allocator) {
	for effect in effects {
		switch typed in effect {
		case Line_Conversion_Wire:
			delete(typed.points, allocator)

		case Patch_Effect_Wire:
			delete_props_wire(typed.patch.props, allocator)
		}
	}

	delete(effects, allocator)
}

// Conversions allocate from `allocator` what their wire slices need; delete_op_wire frees it.
op_wire :: proc(op: core.Op, allocator := context.allocator) -> Op_Wire {
	switch op.type {
	case .add:
		return Add_Op_Wire{op.op_id, op.type, object_wire(op.object.? or_else {}, allocator)}

	case .update:
		patch := op.patch.? or_else {}
		return Update_Op_Wire{op.op_id, op.type, op.id, op.kind, object_patch_wire(patch, allocator)}

	case .delete:
		return Delete_Op_Wire{op.op_id, op.type, op.id}

	case .meta:
		patch := op.meta.? or_else {}
		return Meta_Op_Wire{op.op_id, op.type, Meta_Patch_Wire{name = patch.name, skull = patch.skull, square_scale = listed_scale_wire(patch.square_scale), hex_scale = listed_scale_wire(patch.hex_scale)}}

	case .batch:
		return Batch_Op_Wire{op.op_id, op.type, batched_ops_wire(op.ops, allocator)}

	case .revert:
		return Revert_Op_Wire{op.op_id, op.type, op.reverted_seq, batched_ops_wire(op.ops, allocator)}
	}

	return nil
}

delete_op_wire :: proc(wire: Op_Wire, allocator := context.allocator) {
	switch typed in wire {
	case Add_Op_Wire:
		delete_props_wire(typed.object.props, allocator)

	case Update_Op_Wire:
		delete_props_wire(typed.patch.props, allocator)

	case Batch_Op_Wire:
		delete_batched_ops_wire(typed.ops, allocator)

	case Revert_Op_Wire:
		delete_batched_ops_wire(typed.ops, allocator)

	case Delete_Op_Wire, Meta_Op_Wire:
	}
}

@(private = "file")
delete_batched_ops_wire :: proc(ops: []Batched_Op_Wire, allocator: runtime.Allocator) {
	for batched in ops {
		switch typed in batched {
		case Batched_Add_Wire:
			delete_props_wire(typed.object.props, allocator)

		case Batched_Update_Wire:
			delete_props_wire(typed.patch.props, allocator)

		case Batched_Delete_Wire:
			delete_effects_wire(typed.effects, allocator)
			delete(typed.deleted, allocator)
		}
	}

	delete(ops, allocator)
}

@(private = "file")
batched_ops_wire :: proc(ops: []core.Op, allocator: runtime.Allocator) -> []Batched_Op_Wire {
	wire := make([]Batched_Op_Wire, len(ops), allocator)

	for op, index in ops {
		#partial switch op.type {
		case .add:
			wire[index] = Batched_Add_Wire{op.type, object_wire(op.object.? or_else {}, allocator)}

		case .update:
			wire[index] = Batched_Update_Wire{op.type, op.id, op.kind, object_patch_wire(op.patch.? or_else {}, allocator)}

		case .delete:
			ids := make([]string, len(op.deleted), allocator)
			copy(ids, op.deleted)
			wire[index] = Batched_Delete_Wire{op.type, op.id, effects_wire(op.effects, allocator), ids}
		}
	}

	return wire
}

@(private = "file")
object_patch_wire :: proc(patch: core.Object_Patch, allocator: runtime.Allocator) -> Object_Patch_Wire {
	return Object_Patch_Wire{patch.parent, patch.x, patch.y, patch.w, patch.h, patch.rot, patch.z, props_wire(patch.props, allocator)}
}
