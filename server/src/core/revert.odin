package core

import "base:runtime"
import "core:container/queue"
import "core:slice"
import "core:strings"

// One object as a revert record holds it ([MEM-1m]): as it was just before the op, if it existed,
// and the ops it reflected just before and just after the op ([OPS-16b]). `id` borrows the key of
// the object's reflection, which outlives every record holding the object.
@(private)
Reverted_Object :: struct {
	id:               string,
	before:           Maybe(Object),
	reflected_before: i64,
	reflected_after:  i64,
}

@(private)
Revert_Record :: struct {
	objects: []Reverted_Object,
	bytes:   int,
}

// The op an object reflects ([OPS-16b]), and how many records hold the object.
@(private)
Reflection :: struct {
	seq:     i64,
	holders: int,
}

// A chamber's revert records by the seq of their op, with `order` listing those seqs oldest first
// ([MEM-1m]). What an object reflects is only compared while a record holds the object, so
// `reflections` keeps only those objects, and any other reads as reflecting seq 0, no op at all:
// that includes every object as it loaded, since no record reaches back past a load ([MEM-1n]).
Revert_Records :: struct {
	held:        map[i64]Revert_Record,
	order:       queue.Queue(i64),
	reflections: map[string]Reflection,
	bytes:       int,
}

@(private)
revert_records_init :: proc(records: ^Revert_Records, allocator: runtime.Allocator) {
	records.held = make(map[i64]Revert_Record, allocator)
	queue.init(&records.order, allocator = allocator)
	records.reflections = make(map[string]Reflection, allocator)
}

@(private)
revert_records_destroy :: proc(records: ^Revert_Records, allocator: runtime.Allocator) {
	for _, record in records.held {
		free_revert_record(record, allocator)
	}
	delete(records.held)
	queue.destroy(&records.order)

	for id in records.reflections {
		delete(id, allocator)
	}
	delete(records.reflections)

	records.bytes = 0
}

// Keeps the record of the op that took `seq`, holding each object it touched as it was before
// ([MEM-1m]). Each then reflects the op, or for an object a revert put back, the op `put_back` names
// ([OPS-16b]). The oldest records go while the records are over the limit ([MEM-1l]), so a record
// over the limit on its own goes too, after every older one.
@(private)
keep_revert_record :: proc(chambers: ^Chambers, records: ^Revert_Records, seq: i64, touched: Touched, put_back: map[string]i64) {
	record := Revert_Record{objects = make([]Reverted_Object, len(touched.ids), chambers.allocator)}

	for id, index in touched.ids {
		after, restored := put_back[id]
		if !restored {
			after = seq
		}

		key, reflection := held_reflection(records, id, chambers.allocator)
		record.objects[index] = Reverted_Object{id = key, reflected_before = reflection.seq, reflected_after = after}
		if prior, existed := touched.prior[id].?; existed {
			record.objects[index].before = clone_object(prior, chambers.allocator)
		}

		reflection.seq = after
		reflection.holders += 1
	}

	record.bytes = revert_record_bytes(record.objects)
	records.held[seq] = record
	queue.push_back(&records.order, seq)
	records.bytes += record.bytes

	for revert_records_over_quota(chambers, records.bytes) {
		drop_oldest_revert_record(records, chambers.allocator)
	}
}

// The reflection of an object about to be held by one more record, made for it if no record held it.
@(private = "file")
held_reflection :: proc(records: ^Revert_Records, id: string, allocator: runtime.Allocator) -> (key: string, reflection: ^Reflection) {
	key_slot, reflection_slot, inserted, _ := map_entry(&records.reflections, id)
	if inserted {
		key_slot^ = strings.clone(id, allocator)
	}

	return key_slot^, reflection_slot
}

@(private = "file")
drop_oldest_revert_record :: proc(records: ^Revert_Records, allocator: runtime.Allocator) {
	seq := queue.pop_front(&records.order)
	_, record := delete_key(&records.held, seq)
	records.bytes -= record.bytes

	release_reflections(records, record, allocator)
	free_revert_record(record, allocator)
}

@(private = "file")
free_revert_record :: proc(record: Revert_Record, allocator: runtime.Allocator) {
	for object in record.objects {
		if before, existed := object.before.?; existed {
			free_object(before, allocator)
		}
	}

	delete(record.objects, allocator)
}

// Ends the record's hold on each object it names, forgetting what an object reflects once no record
// holds it. The record's ids are those reflections' keys, so it must not read them afterwards.
@(private = "file")
release_reflections :: proc(records: ^Revert_Records, record: Revert_Record, allocator: runtime.Allocator) {
	for object in record.objects {
		reflection := &records.reflections[object.id]
		reflection.holders -= 1

		if reflection.holders == 0 {
			key, _ := delete_key(&records.reflections, object.id)
			delete(key, allocator)
		}
	}
}

@(private)
reflected_op :: proc(records: ^Revert_Records, id: string) -> i64 {
	return records.reflections[id].seq
}

// Puts back every object the op that took `op.reverted_seq` changed, as it was just before that op,
// as one op with one seq ([OPS-16]): first each object that existed then, then a delete of each one
// that did not, as a delete would delete it at that moment ([OPS-16g]). It is validated and judged
// once, on the state it leaves ([OPS-16e]), and its event is never too large ([SYNC-9d]).
@(private)
submit_revert :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op) -> (seq: Maybe(i64), applied: bool, rejection: Op_Rejection) {
	record, held := chamber.reverts.held[op.reverted_seq]
	if !held {
		return nil, false, .revert_expired
	}

	if rejection = revert_conflict(chamber, record); rejection != .none {
		return nil, false, rejection
	}

	objects := slice.clone(record.objects, context.temp_allocator)
	slice.sort_by(objects, proc(a, b: Reverted_Object) -> bool {
		return parents_first(a.before, a.id, b.before, b.id)
	})

	touched := make_touched()
	put_back := make(map[string]i64, len(objects), context.temp_allocator)
	for object in objects {
		touch(&touched, chamber, object.id)
		put_back[strings.clone(object.id, context.temp_allocator)] = object.reflected_before
	}

	bytes_before, objects_before := chamber.object_bytes, len(chamber.objects)

	for object in objects {
		if before, existed := object.before.?; existed {
			put_back_object(chambers, chamber, before)
		}
	}

	applied_ops := make([dynamic]Op, context.temp_allocator)
	restored_lines := make([dynamic]string, context.temp_allocator)
	for object in objects {
		append_putting_back(&applied_ops, &restored_lines, touched, object)
	}

	for id in removed_ids(chamber, objects) {
		applied, effects, gone, _ := delete_object(chambers, chamber, Op{type = .delete, id = id}, &touched)
		if !gone {
			append(&applied_ops, batch_entry(applied, effects))
		}
	}

	if rejection = revert_end_rejection(chambers, chamber, objects, bytes_before, objects_before); rejection != .none {
		roll_back(chambers, chamber, touched)
		return nil, false, rejection
	}

	reverting := Op{op_id = op.op_id, type = .revert, reverted_seq = op.reverted_seq, ops = applied_ops[:]}
	event, _ := rendered_op_event(chambers, chamber, client, reverting, restored_line_ends(chamber, restored_lines[:]))

	return commit_object_op(chambers, chamber, &event, touched, put_back), true, .none
}

// [OPS-16c] when an object the op changed no longer reflects what it did just after the op, then
// [OPS-16h] when putting an object back would change its kind.
@(private = "file")
revert_conflict :: proc(chamber: ^Chamber, record: Revert_Record) -> Op_Rejection {
	for object in record.objects {
		if reflected_op(&chamber.reverts, object.id) != object.reflected_after {
			return .revert_superseded
		}
	}

	for object in record.objects {
		before, existed := object.before.?
		current, live := chamber.objects[object.id]
		if existed && live && current.kind != before.kind {
			return .kind_mismatch
		}
	}

	return .none
}

// Frames, then rooms, then other objects, then lines, each by id, so a client adding them back in
// that order meets every parent and attached object before what names it.
@(private = "file")
parents_first :: proc(a: Maybe(Object), a_id: string, b: Maybe(Object), b_id: string) -> bool {
	a_depth, b_depth := put_back_depth(a), put_back_depth(b)
	if a_depth != b_depth {
		return a_depth < b_depth
	}

	return a_id < b_id
}

@(private = "file")
put_back_depth :: proc(object: Maybe(Object)) -> int {
	if before, existed := object.?; existed {
		return nesting_depth(before.kind)
	}

	return 0
}

@(private = "file")
nesting_depth :: proc(kind: Object_Kind) -> int {
	switch kind {
	case .frame:
		return 0

	case .room, .hex:
		return 1

	case .note, .image, .poi:
		return 2

	case .line:
		return 3
	}

	return 2
}

@(private = "file")
put_back_object :: proc(chambers: ^Chambers, chamber: ^Chamber, before: Object) {
	if current, live := chamber.objects[before.id]; live {
		drop_object(chambers, chamber, current)
	}

	place_object(chambers, chamber, clone_object(before, chambers.allocator))
}

// What putting `object` back did, against the object as it was before the revert ([SYNC-3c]): an
// add when it was gone, or an update of the fields it put back with `props` whole. A line whose
// ends alone came back is listed in `restored_lines` instead, for the event's effects.
@(private = "file")
append_putting_back :: proc(applied_ops: ^[dynamic]Op, restored_lines: ^[dynamic]string, touched: Touched, object: Reverted_Object) {
	before, existed := object.before.?
	if !existed {
		return
	}

	current, was_live := touched.prior[object.id].?
	switch {
	case !was_live:
		append(applied_ops, Op{type = .add, object = clone_object(before, context.temp_allocator)})

	case only_line_ends_differ(current, before):
		append(restored_lines, strings.clone(before.id, context.temp_allocator))

	case:
		if patch, changed := putting_back_patch(current, before); changed {
			append(applied_ops, Op{type = .update, id = strings.clone(before.id, context.temp_allocator), kind = before.kind, patch = patch})
		}
	}
}

@(private = "file")
only_line_ends_differ :: proc(current, restored: Object) -> bool {
	current_line, is_line := current.props.(Line_Props)
	restored_line, _ := restored.props.(Line_Props)

	return is_line && same_placement(current, restored) && line_props_equal_but_ends(current_line, restored_line) && !slice.equal(current_line.points, restored_line.points)
}

@(private = "file")
same_placement :: proc(a, b: Object) -> bool {
	return a.parent == b.parent && a.x == b.x && a.y == b.y && a.w == b.w && a.h == b.h && a.rot == b.rot && a.z == b.z
}

// The top-level fields that differ, `props` whole; a changed parent brings the coordinates with it,
// as an update that moves an object between parents carries them ([OPS-10]).
@(private = "file")
putting_back_patch :: proc(current, restored: Object) -> (patch: Object_Patch, changed: bool) {
	if current.parent != restored.parent {
		patch.parent, patch.x, patch.y = restored.parent, restored.x, restored.y
		changed = true
	}

	if current.x != restored.x || current.y != restored.y {
		patch.x, patch.y = restored.x, restored.y
		changed = true
	}

	if current.w != restored.w {
		patch.w = restored.w
		changed = true
	}

	if current.h != restored.h {
		patch.h = restored.h
		changed = true
	}

	if current.rot != restored.rot {
		patch.rot = restored.rot
		changed = true
	}

	if current.z != restored.z {
		patch.z = restored.z
		changed = true
	}

	if !props_equal(current.props, restored.props) {
		patch.props = restored.props
		changed = true
	}

	return clone_patch(patch, context.temp_allocator), changed
}

// The ids of the objects the revert removes, lines first and containers last, so no removal frees
// an end of a line the revert also removes ([LINE-4e]), nor takes or releases an object the revert
// removes on its own.
@(private = "file")
removed_ids :: proc(chamber: ^Chamber, objects: []Reverted_Object) -> []string {
	Removal :: struct {
		id:    string,
		depth: int,
	}

	removals := make([dynamic]Removal, context.temp_allocator)
	for object in objects {
		current, live := chamber.objects[object.id]
		if object.before == nil && live {
			append(&removals, Removal{strings.clone(object.id, context.temp_allocator), nesting_depth(current.kind)})
		}
	}

	slice.sort_by(removals[:], proc(a, b: Removal) -> bool {
		if a.depth != b.depth {
			return a.depth > b.depth
		}

		return a.id < b.id
	})

	ids := make([]string, len(removals), context.temp_allocator)
	for removal, index in removals {
		ids[index] = removal.id
	}

	return ids
}

// [OPS-16e]: each object put back is validated against the objects the revert leaves, and the
// quotas judge that state once.
@(private = "file")
revert_end_rejection :: proc(chambers: ^Chambers, chamber: ^Chamber, objects: []Reverted_Object, bytes_before, objects_before: int) -> Op_Rejection {
	for object in objects {
		if object.before == nil {
			continue
		}

		if current, live := chamber.objects[object.id]; live {
			if rejection := validate_placed_object(chambers, chamber, current, false); rejection != .none {
				return rejection
			}
		}
	}

	if rejection := revert_object_quota_rejection(chambers, chamber, objects_before); rejection != .none {
		return rejection
	}

	return state_quota_rejection(chambers, chamber, bytes_before)
}

// Each line whose ends alone came back, with its ends as the revert leaves them, applied after the
// event's ops ([SYNC-3c], [LINE-4b]); a later delete in the same revert may have freed one again.
@(private = "file")
restored_line_ends :: proc(chamber: ^Chamber, restored_lines: []string) -> []Effect {
	effects := make([dynamic]Effect, 0, len(restored_lines), context.temp_allocator)

	for id in restored_lines {
		if line, live := chamber.objects[id]; live {
			append(&effects, Effect{id, Line_Conversion{clone_line_ends(line.props.(Line_Props).points, context.temp_allocator)}})
		}
	}

	return effects[:]
}
