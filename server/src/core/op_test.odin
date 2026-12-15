package core

import "core:fmt"
import "core:reflect"
import "core:slice"
import "core:strings"
import "core:testing"
import "core:time"

// A short test name (up to 16 bytes) as the canonical uuid an object must carry ([OPS-17]): the
// name's bytes in hexadecimal, so different names give different ids and ids sort as their names do.
uid :: proc(name: string) -> string {
	assert(len(name) <= 16)

	hex := "0123456789abcdef"
	digits: [16]byte
	copy(digits[:], name)

	id := make([]byte, OBJECT_ID_BYTES, context.temp_allocator)
	at := 0
	for digit, index in digits {
		if index == 4 || index == 6 || index == 8 || index == 10 {
			id[at] = '-'
			at += 1
		}

		id[at], id[at + 1] = hex[digit >> 4], hex[digit & 0xf]
		at += 2
	}

	return string(id)
}

test_note :: proc(id: string, x: f64 = 1, y: f64 = 2) -> Object {
	return Object{id = id, kind = .note, x = x, y = y, w = 30, h = 40, props = Note_Props{"text", "#ff0000", 12, true}}
}

add_op :: proc(op_id: string, object: Object, assign_z := true) -> Op {
	return Op{op_id = op_id, type = .add, object = object, assign_z = assign_z}
}

meta_op :: proc(op_id: string) -> Op {
	return Op{op_id = op_id, type = .meta, meta = Meta_Patch{}}
}

op_chamber :: proc(t: ^testing.T, double: ^Storage_Double, chambers: ^Chambers) -> (chamber: ^Chamber, client: Client) {
	chamber = joined_chamber(t, double, chambers)

	return chamber, Client{chamber.id, "a", "A"}
}

@(test)
an_add_assigns_the_next_z_and_records_the_object :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	first, _, _ := submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"))))
	second, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-2", test_note(uid("b"))))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, first.?, i64(1))
	testing.expect_value(t, second.?, i64(2))
	testing.expect_value(t, chamber.objects[uid("a")].z, 1)
	testing.expect_value(t, chamber.objects[uid("b")].z, 2)
	testing.expect_value(t, double.appended[1].op.object.?.z, 2)
	testing.expect_value(t, double.changes[1].upserted[0].id, uid("b"))
}

@(test)
an_add_keeps_a_supplied_z :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	note := test_note(uid("a"))
	note.z = 7
	submit_op(&chambers, chamber.id, client, add_op("op-1", note, assign_z = false))

	testing.expect_value(t, chamber.objects[uid("a")].z, 7)
}

@(test)
a_carried_z_beyond_the_limit_is_an_invalid_payload_alone_or_in_a_batch :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	far := test_note(uid("a"))
	far.z = Z_LIMIT + 1
	_, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-1", far, assign_z = false))
	testing.expect_value(t, rejection, Op_Rejection.invalid_payload)

	far.z = -Z_LIMIT - 1
	_, _, rejection = submit_op(&chambers, chamber.id, client, add_op("op-1", far, assign_z = false))
	testing.expect_value(t, rejection, Op_Rejection.invalid_payload)
	testing.expect_value(t, chamber.seq, i64(0))
	testing.expect(t, uid("a") not_in chamber.objects)

	submit_op(&chambers, chamber.id, client, add_op("op-2", test_note(uid("b"))))
	_, _, rejection = submit_op(&chambers, chamber.id, client, Op{op_id = "op-3", type = .update, id = uid("b"), kind = .note, patch = Object_Patch{z = Z_LIMIT + 1}})
	testing.expect_value(t, rejection, Op_Rejection.invalid_payload)
	testing.expect_value(t, chamber.objects[uid("b")].z, 1)

	batched := test_note(uid("c"))
	batched.z = Z_LIMIT + 1
	_, _, rejection = submit_op(&chambers, chamber.id, client, batch_op("b-1", add_op("", test_note(uid("d"))), add_op("", batched, assign_z = false)))
	testing.expect_value(t, rejection, Op_Rejection.invalid_payload)
	testing.expect(t, uid("d") not_in chamber.objects)
	testing.expect(t, uid("c") not_in chamber.objects)
	testing.expect_value(t, chamber.seq, i64(1))
}

@(test)
a_carried_z_beyond_the_limit_wins_over_stale_and_retry :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	far := test_note(uid("a"))
	far.z = Z_LIMIT + 1
	_, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-1", far, assign_z = false), MAX_OP_AGE + time.Millisecond)
	testing.expect_value(t, rejection, Op_Rejection.invalid_payload)

	seq, _, _ := submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"))))
	testing.expect_value(t, seq.?, i64(1))

	retried: Maybe(i64)
	retried, _, rejection = submit_op(&chambers, chamber.id, client, add_op("op-1", far, assign_z = false))
	testing.expect_value(t, rejection, Op_Rejection.invalid_payload)
	testing.expect(t, retried == nil)
	testing.expect_value(t, chamber.seq, i64(1))
	testing.expect_value(t, len(double.appended), 1)
}

@(test)
a_batch_members_bad_z_wins_over_an_earlier_members_rejection :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("b"))))

	far := test_note(uid("c"))
	far.z = Z_LIMIT + 1
	_, _, rejection := submit_op(&chambers, chamber.id, client, batch_op("b-1", add_op("", test_note(uid("b"))), add_op("", far, assign_z = false)))

	testing.expect_value(t, rejection, Op_Rejection.invalid_payload)
	testing.expect_value(t, chamber.seq, i64(1))
	testing.expect_value(t, len(chamber.objects), 1)
	testing.expect_value(t, len(double.appended), 1)
}

@(test)
an_update_without_z_applies_to_an_object_stored_beyond_the_limit :: proc(t: ^testing.T) {
	double: Storage_Double
	far := test_note("far")
	far.z = Z_LIMIT + 1
	double.projected = []Object{far}
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	_, _, rejection := submit_op(&chambers, chamber.id, client, Op{op_id = "op-1", type = .update, id = "far", kind = .note, patch = Object_Patch{x = 9}})

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.objects["far"].x, 9)
	testing.expect_value(t, chamber.objects["far"].z, Z_LIMIT + 1)
}

@(test)
a_revert_restoring_a_z_beyond_the_limit_applies :: proc(t: ^testing.T) {
	double: Storage_Double
	far := test_note("far")
	far.z = Z_LIMIT + 1
	double.projected = []Object{far}
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	moved, _, rejection := submit_op(&chambers, chamber.id, client, Op{op_id = "op-1", type = .update, id = "far", kind = .note, patch = Object_Patch{z = 3}})
	testing.expect_value(t, rejection, Op_Rejection.none)

	_, _, rejection = submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .revert, reverted_seq = moved.?})

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.objects["far"].z, Z_LIMIT + 1)
}

@(test)
a_live_id_cannot_be_added_twice_but_a_deleted_one_can :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"))))
	duplicate, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-2", test_note(uid("a"))))

	testing.expect_value(t, rejection, Op_Rejection.duplicate_id)
	testing.expect(t, duplicate == nil)

	submit_op(&chambers, chamber.id, client, Op{op_id = "op-3", type = .delete, id = uid("a")})
	_, _, rejection = submit_op(&chambers, chamber.id, client, add_op("op-4", test_note(uid("a"))))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.seq, i64(3))
}

@(test)
an_update_replaces_only_listed_fields :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"))))
	_, _, rejection := submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .update, id = uid("a"), kind = .note, patch = Object_Patch{x = 9}})

	updated := chamber.objects[uid("a")]
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, updated.x, 9)
	testing.expect_value(t, updated.y, 2)
	testing.expect_value(t, updated.w, 30)
	testing.expect_value(t, updated.props.(Note_Props).text, "text")
	testing.expect_value(t, double.changes[1].upserted[0].x, 9)
}

@(test)
a_props_patch_replaces_all_props :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"))))
	submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .update, id = uid("a"), kind = .note, patch = Object_Patch{props = Note_Props{"new", "#0000ff", 14, true}}})

	testing.expect_value(t, chamber.objects[uid("a")].props.(Note_Props), Note_Props{"new", "#0000ff", 14, true})
}

@(test)
props_of_another_kind_are_invalid :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"))))
	_, _, rejection := submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .update, id = uid("a"), kind = .note, patch = Object_Patch{props = Poi_Props{shape = .point, label = "", color = "#0000ff"}}})

	testing.expect_value(t, rejection, Op_Rejection.invalid_payload)
	testing.expect_value(t, chamber.seq, i64(1))
}

@(test)
an_update_naming_another_kind_is_a_kind_mismatch :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	gate := Object{id = uid("gate"), kind = .poi, w = 10, h = 10, props = Poi_Props{shape = .rect, color = "#c9a66b"}}
	submit_op(&chambers, chamber.id, client, add_op("op-1", gate))

	_, _, rejection := submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .update, id = uid("gate"), kind = .room, patch = Object_Patch{x = 10}})
	testing.expect_value(t, rejection, Op_Rejection.kind_mismatch)

	_, _, rejection = submit_op(&chambers, chamber.id, client, Op{op_id = "op-3", type = .update, id = uid("gate"), kind = .room, patch = Object_Patch{props = Room_Props{shape = .rect, color = "#c9a66b"}}})
	testing.expect_value(t, rejection, Op_Rejection.kind_mismatch)
	testing.expect_value(t, chamber.seq, i64(1))
	testing.expect_value(t, chamber.objects[uid("gate")].x, 0)
}

@(test)
an_update_records_the_kind_it_names :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := Object{id = uid("hall"), kind = .room, w = 40, h = 20, props = Room_Props{shape = .rect, color = "#d9d2c3"}}
	gate := Object{id = uid("gate"), kind = .poi, w = 10, h = 10, props = Poi_Props{shape = .rect, color = "#c9a66b"}}
	submit_op(&chambers, chamber.id, client, add_op("op-1", hall))
	submit_op(&chambers, chamber.id, client, add_op("op-2", gate))

	_, _, rejection := submit_op(&chambers, chamber.id, client, Op{op_id = "op-3", type = .update, id = uid("gate"), kind = .poi, patch = Object_Patch{props = Poi_Props{shape = .point, color = "#c9a66b"}}})
	testing.expect_value(t, rejection, Op_Rejection.invalid_size)
	testing.expect_value(t, chamber.seq, i64(2))

	_, _, rejection = submit_op(&chambers, chamber.id, client, Op{op_id = "op-4", type = .update, id = uid("hall"), kind = .room, patch = Object_Patch{props = Room_Props{shape = .ellipse, color = "#d9d2c3"}}})
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.objects[uid("hall")].props.(Room_Props).shape, Room_Shape.ellipse)

	recorded := double.appended[len(double.appended) - 1].op
	testing.expect_value(t, recorded.kind, Object_Kind.room)
	testing.expect_value(t, recorded.patch.?.props.(Room_Props).shape, Room_Shape.ellipse)
}

@(test)
a_point_poi_has_no_size :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	point := Object{id = uid("statue"), kind = .poi, w = 10, h = 10, props = Poi_Props{shape = .point, color = "#c9a66b"}}
	_, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-1", point))
	testing.expect_value(t, rejection, Op_Rejection.invalid_size)

	point.w, point.h = 0, 0
	_, _, rejection = submit_op(&chambers, chamber.id, client, add_op("op-2", point))
	testing.expect_value(t, rejection, Op_Rejection.none)

	rect := Object{id = uid("gate"), kind = .poi, props = Poi_Props{shape = .rect, color = "#c9a66b"}}
	_, _, rejection = submit_op(&chambers, chamber.id, client, add_op("op-3", rect))
	testing.expect_value(t, rejection, Op_Rejection.invalid_size)

	ellipse := Object{id = uid("pool"), kind = .poi, props = Poi_Props{shape = .ellipse, color = "#c9a66b"}}
	_, _, rejection = submit_op(&chambers, chamber.id, client, add_op("op-4", ellipse))
	testing.expect_value(t, rejection, Op_Rejection.invalid_size)

	ellipse.w, ellipse.h = 20, 10
	_, _, rejection = submit_op(&chambers, chamber.id, client, add_op("op-5", ellipse))
	testing.expect_value(t, rejection, Op_Rejection.none)
}

@(test)
a_patch_naming_an_immutable_field_is_rejected :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"))))

	for field in Immutable_Field {
		_, _, rejection := submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .update, id = uid("a"), kind = .note, patch = Object_Patch{named_immutable = {field}}})
		testing.expect_value(t, rejection, Op_Rejection.immutable_field)
	}
}

@(test)
an_update_or_delete_of_an_unknown_id_is_a_no_op :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	updated, _, update_rejection := submit_op(&chambers, chamber.id, client, Op{op_id = "op-1", type = .update, id = "nowhere", kind = .poi, patch = Object_Patch{x = 1}})
	deleted, _, delete_rejection := submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .delete, id = "nowhere"})

	testing.expect(t, updated == nil && deleted == nil)
	testing.expect_value(t, update_rejection, Op_Rejection.none)
	testing.expect_value(t, delete_rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.seq, i64(0))
	testing.expect_value(t, len(double.appended), 0)
}

@(test)
sizes_must_be_positive_except_on_lines :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	for size in ([][2]f64{{0, 10}, {10, 0}, {-1, 10}}) {
		note := test_note(uid("a"))
		note.w, note.h = size[0], size[1]
		_, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-1", note))
		testing.expect_value(t, rejection, Op_Rejection.invalid_size)
	}

	line := test_line(uid("c"), 0, 0, Free_End{0, 0}, Free_End{1, 1})
	line.w = 1
	_, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-2", line))
	testing.expect_value(t, rejection, Op_Rejection.invalid_size)

	submit_op(&chambers, chamber.id, client, add_op("op-3", test_note(uid("a"))))
	_, _, rejection = submit_op(&chambers, chamber.id, client, Op{op_id = "op-4", type = .update, id = uid("a"), kind = .note, patch = Object_Patch{h = 0}})
	testing.expect_value(t, rejection, Op_Rejection.invalid_size)
	testing.expect_value(t, chamber.objects[uid("a")].h, 40)
}

@(test)
only_an_op_taking_a_new_seq_reports_applied :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	_, applied, rejection := submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"))))
	testing.expect(t, applied)

	_, applied, _ = submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"))))
	testing.expect(t, !applied)

	_, applied, _ = submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .delete, id = uid("gone")})
	testing.expect(t, !applied)

	_, applied, rejection = submit_op(&chambers, chamber.id, client, add_op("op-3", test_note(uid("a"))))
	testing.expect_value(t, rejection, Op_Rejection.duplicate_id)
	testing.expect(t, !applied)
}

@(test)
a_retried_op_answers_its_original_seq_without_applying_again :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	first, _, _ := submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"))))
	retried, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"))))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, retried.?, first.?)
	testing.expect_value(t, chamber.seq, i64(1))
	testing.expect_value(t, len(double.appended), 1)
}

@(test)
op_ids_are_scoped_to_the_sending_client :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, alice := op_chamber(t, &double, &chambers)
	bob := Client{chamber.id, "b", "B"}

	first, _, _ := submit_op(&chambers, chamber.id, alice, add_op("op-1", test_note(uid("a"))))
	second, _, _ := submit_op(&chambers, chamber.id, bob, add_op("op-1", test_note(uid("b"))))

	testing.expect_value(t, first.?, i64(1))
	testing.expect_value(t, second.?, i64(2))
}

@(test)
rejected_and_no_op_submissions_are_not_remembered :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	orphan := test_note(uid("a"))
	orphan.parent = uid("hall")
	_, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-1", orphan))
	testing.expect_value(t, rejection, Op_Rejection.parent_not_container)

	no_op, _, _ := submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .delete, id = uid("hall")})
	testing.expect(t, no_op == nil)

	hall := Object{id = uid("hall"), kind = .room, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect}}
	submit_op(&chambers, chamber.id, client, add_op("op-3", hall))

	added, _, _ := submit_op(&chambers, chamber.id, client, add_op("op-1", orphan))
	deleted, _, _ := submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .delete, id = uid("a")})

	testing.expect_value(t, added.?, i64(2))
	testing.expect_value(t, deleted.?, i64(3))
}

@(test)
a_parent_must_name_a_live_container :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("scrap"))))

	child := test_note(uid("a"))
	child.parent = uid("scrap")
	_, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-2", child))
	testing.expect_value(t, rejection, Op_Rejection.parent_not_container)

	submit_op(&chambers, chamber.id, client, add_op("op-3", test_note(uid("a"))))
	_, _, rejection = submit_op(&chambers, chamber.id, client, Op{op_id = "op-4", type = .update, id = uid("a"), kind = .note, patch = Object_Patch{parent = "nowhere", x = 0.0, y = 0.0}})
	testing.expect_value(t, rejection, Op_Rejection.parent_not_container)
	testing.expect_value(t, chamber.objects[uid("a")].parent, "")
}

@(test)
a_reload_remembers_the_ops_storage_reports_as_recent :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	applied_at := time.time_add(test_now, -RECENT_OP_LIFETIME)
	double.logged = {{"a", "op-1", 1, time.time_add(applied_at, -time.Second)}, {"a", "op-2", 2, applied_at}}
	chamber, client := op_chamber(t, &double, &chambers)
	chamber.seq = 2

	testing.expect_value(t, double.applied_since, time.time_add(test_now, -RECENT_OP_LIFETIME))

	recent, _, _ := submit_op(&chambers, chamber.id, client, meta_op("op-2"))
	expired, _, _ := submit_op(&chambers, chamber.id, client, meta_op("op-1"))

	testing.expect_value(t, recent.?, i64(2))
	testing.expect_value(t, expired.?, i64(3))
}

@(test)
a_client_remembers_only_its_latest_ops :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, alice := op_chamber(t, &double, &chambers)
	bob := Client{chamber.id, "b", "B"}

	submit_op(&chambers, chamber.id, bob, meta_op("op-0"))
	for index in 1 ..= RECENT_OPS_PER_CLIENT + 1 {
		submit_op(&chambers, chamber.id, alice, meta_op(fmt.tprintf("op-%d", index)))
	}

	bobs, _, _ := submit_op(&chambers, chamber.id, bob, meta_op("op-0"))
	remembered, _, _ := submit_op(&chambers, chamber.id, alice, meta_op("op-2"))
	forgotten, _, _ := submit_op(&chambers, chamber.id, alice, meta_op("op-1"))

	testing.expect_value(t, bobs.?, i64(1))
	testing.expect_value(t, remembered.?, i64(3))
	testing.expect_value(t, forgotten.?, i64(RECENT_OPS_PER_CLIENT + 3))
}

@(test)
an_op_is_forgotten_once_it_outlives_the_recent_window :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, meta_op("op-1"))

	test_now = time.time_add(test_now, RECENT_OP_LIFETIME)
	remembered, _, _ := submit_op(&chambers, chamber.id, client, meta_op("op-1"))

	test_now = time.time_add(test_now, time.Millisecond)
	forgotten, _, _ := submit_op(&chambers, chamber.id, client, meta_op("op-1"))

	testing.expect_value(t, remembered.?, i64(1))
	testing.expect_value(t, forgotten.?, i64(2))
}

@(test)
a_sweep_drops_expired_ops_and_their_clients :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.residency.idle_unload = time.Hour
	chamber, alice := op_chamber(t, &double, &chambers)
	bob := Client{chamber.id, "b", "B"}

	submit_op(&chambers, chamber.id, alice, meta_op("op-1"))
	test_now = time.time_add(test_now, time.Minute)
	submit_op(&chambers, chamber.id, bob, meta_op("op-1"))
	test_now = time.time_add(test_now, RECENT_OP_LIFETIME)

	sweep_chambers(&chambers)

	testing.expect(t, "a" not_in chamber.recent_ops.clients)
	testing.expect(t, "b" in chamber.recent_ops.clients)

	test_now = time.time_add(test_now, time.Minute)
	sweep_chambers(&chambers)

	testing.expect_value(t, len(chamber.recent_ops.clients), 0)
	testing.expect_value(t, chamber.recent_ops.bytes, 0)
}

@(test)
an_op_pending_too_long_is_stale_even_when_applied :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	first, _, _ := submit_op(&chambers, chamber.id, client, meta_op("op-1"))
	retried, _, retried_rejection := submit_op(&chambers, chamber.id, client, meta_op("op-1"), MAX_OP_AGE)
	_, _, stale := submit_op(&chambers, chamber.id, client, meta_op("op-1"), MAX_OP_AGE + time.Millisecond)
	_, _, fresh_stale := submit_op(&chambers, chamber.id, client, meta_op("op-2"), MAX_OP_AGE + time.Millisecond)

	testing.expect_value(t, retried_rejection, Op_Rejection.none)
	testing.expect_value(t, retried.?, first.?)
	testing.expect_value(t, stale, Op_Rejection.stale_op)
	testing.expect_value(t, fresh_stale, Op_Rejection.stale_op)
	testing.expect_value(t, chamber.seq, i64(1))
}

@(test)
an_op_id_is_one_to_64_bytes :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	_, _, empty := submit_op(&chambers, chamber.id, client, meta_op(""))
	_, _, long := submit_op(&chambers, chamber.id, client, meta_op(strings.repeat("o", MAX_OP_ID_BYTES + 1, context.temp_allocator)))
	longest, _, _ := submit_op(&chambers, chamber.id, client, meta_op(strings.repeat("o", MAX_OP_ID_BYTES, context.temp_allocator)))

	testing.expect_value(t, empty, Op_Rejection.invalid_payload)
	testing.expect_value(t, long, Op_Rejection.invalid_payload)
	testing.expect_value(t, longest.?, i64(1))
}

test_line :: proc(id: string, x, y: f64, ends: ..Line_End) -> Object {
	points := slice.clone(ends, context.temp_allocator)

	return Object{id = id, kind = .line, x = x, y = y, props = Line_Props{color = "#6b5b45", points = points}}
}

@(test)
line_ends_must_be_valid :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := Object{id = uid("hall"), kind = .room, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect}}
	submit_op(&chambers, chamber.id, client, add_op("op-1", hall))
	submit_op(&chambers, chamber.id, client, add_op("op-2", test_line(uid("rope"), 0, 0, Free_End{0, 0}, Free_End{1, 1})))

	winding := test_line(uid("c"), 0, 0, Free_End{0, 0}, Free_End{1, 1})
	most := test_line(uid("c"), 0, 0, Free_End{0, 0}, Free_End{1, 1})
	(&winding.props.(Line_Props)).bends = make([]Line_Bend, MAX_LINE_BENDS + 1, context.temp_allocator)
	(&most.props.(Line_Props)).bends = make([]Line_Bend, MAX_LINE_BENDS, context.temp_allocator)

	cases := []struct {
		object:   Object,
		expected: Op_Rejection,
	} {
		{test_line(uid("c"), 0, 0, Free_End{0, 0}), .invalid_line},
		{test_line(uid("c"), 0, 0, Free_End{0, 0}, Free_End{1, 1}, Free_End{2, 2}), .invalid_line},
		{winding, .invalid_line},
		{most, .none},
		{test_line(uid("c"), 0, 0, Free_End{0, 0}, Attached_End{"nowhere"}), .invalid_attachment},
		{test_line(uid("c"), 0, 0, Free_End{0, 0}, Attached_End{uid("rope")}), .invalid_attachment},
		{test_line(uid("c"), 0, 0, Attached_End{uid("hall")}, Free_End{1, 1}), .none},
		{test_line(uid("c"), 0, 0, Attached_End{uid("hall")}, Attached_End{uid("hall")}), .none},
	}

	for entry, index in cases {
		_, _, rejection := submit_op(&chambers, chamber.id, client, add_op(fmt.tprintf("op-c%d", index), entry.object))
		testing.expectf(t, rejection == entry.expected, "case %d: expected %v, got %v", index, entry.expected, rejection)
		delete_key(&chamber.objects, uid("c"))
	}
}

decorated_line :: proc(id: string, decorations: ..Line_Decoration) -> Object {
	line := test_line(id, 0, 0, Free_End{0, 0}, Free_End{1, 1})
	(&line.props.(Line_Props)).decorations = slice.clone(decorations, context.temp_allocator)

	return line
}

@(test)
a_line_lists_its_decorations_in_enum_order :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", decorated_line(uid("rope"), .crossed, .double)))

	expected := []Line_Decoration{.double, .crossed}
	testing.expect(t, slice.equal(chamber.objects[uid("rope")].props.(Line_Props).decorations, expected))
	testing.expect(t, slice.equal(double.appended[0].op.object.?.props.(Line_Props).decorations, expected))
	testing.expect(t, slice.equal(double.changes[0].upserted[0].props.(Line_Props).decorations, expected))

	reordered := decorated_line(uid("rope"), .crossed, .double).props
	submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .update, id = uid("rope"), kind = .line, patch = Object_Patch{props = reordered}})

	testing.expect(t, slice.equal(double.appended[1].op.patch.?.props.(Line_Props).decorations, expected))
}

@(test)
an_empty_decoration_list_is_no_decorations :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	line := decorated_line(uid("rope"))
	(&line.props.(Line_Props)).decorations = make([]Line_Decoration, 0, context.temp_allocator)
	_, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-1", line))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect(t, chamber.objects[uid("rope")].props.(Line_Props).decorations == nil)
}

@(test)
a_repeated_decoration_is_an_invalid_payload :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	_, _, repeated := submit_op(&chambers, chamber.id, client, add_op("op-1", decorated_line(uid("rope"), .double, .double)))
	submit_op(&chambers, chamber.id, client, add_op("op-2", decorated_line(uid("rope"), .double)))
	_, _, patched := submit_op(&chambers, chamber.id, client, Op{op_id = "op-3", type = .update, id = uid("rope"), kind = .line, patch = Object_Patch{props = decorated_line(uid("rope"), .crossed, .crossed).props}})

	testing.expect_value(t, repeated, Op_Rejection.invalid_payload)
	testing.expect_value(t, patched, Op_Rejection.invalid_payload)
	testing.expect(t, slice.equal(chamber.objects[uid("rope")].props.(Line_Props).decorations, []Line_Decoration{.double}))
}

@(test)
a_polygon_needs_3_to_64_points_within_its_box :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	outline :: proc(kind: Object_Kind, shape: string, points: ..Vertex) -> Object {
		return placed(kind, shape, slice.clone(points, context.temp_allocator))
	}

	preset :: proc(kind: Object_Kind, shape: string) -> Object {
		return placed(kind, shape, nil)
	}

	placed :: proc(kind: Object_Kind, shape: string, points: Maybe([]Vertex)) -> Object {
		props: Props
		if kind == .room {
			props = Room_Props{reflect.enum_from_name(Room_Shape, shape) or_else .rect, "", "#d9d2c3", points, nil}
		} else {
			props = Poi_Props{shape = reflect.enum_from_name(Poi_Shape, shape) or_else .rect, color = "#d9d2c3", points = points}
		}
		return Object{id = uid("p"), kind = kind, w = 40, h = 20, props = props}
	}

	triangle := []Vertex{{0, 0}, {1, 0}, {0.5, 1}}
	too_many := make([]Vertex, MAX_POLYGON_POINTS + 1, context.temp_allocator)

	cases := []struct {
		object:   Object,
		expected: Op_Rejection,
	} {
		{outline(.room, "poly", ..triangle), .none},
		{outline(.poi, "poly", ..triangle), .none},
		{outline(.room, "poly", ..triangle[:2]), .invalid_polygon},
		{outline(.poi, "poly", ..too_many), .invalid_polygon},
		{outline(.room, "poly", ..too_many[:MAX_POLYGON_POINTS]), .none},
		{outline(.room, "poly", {0, 0}, {1.5, 0}, {0.5, 1}), .invalid_polygon},
		{outline(.room, "poly", {0, -0.1}, {1, 0}, {0.5, 1}), .invalid_polygon},
		{outline(.room, "rect", ..triangle), .invalid_polygon},
		{outline(.room, "ellipse"), .invalid_polygon},
		{outline(.poi, "rect"), .invalid_polygon},
		{outline(.poi, "ellipse", ..triangle), .invalid_polygon},
		{outline(.room, "rect"), .invalid_polygon},
		{outline(.room, "poly"), .invalid_polygon},
		{preset(.room, "ellipse"), .none},
		{preset(.poi, "ellipse"), .none},
		{preset(.room, "poly"), .invalid_polygon},
		{preset(.poi, "poly"), .invalid_polygon},
	}

	for entry, index in cases {
		_, _, rejection := submit_op(&chambers, chamber.id, client, add_op(fmt.tprintf("op-p%d", index), entry.object))
		testing.expectf(t, rejection == entry.expected, "case %d: expected %v, got %v", index, entry.expected, rejection)
		delete_key(&chamber.objects, uid("p"))
	}
}

@(test)
an_image_needs_a_stored_upload_and_storage_to_answer :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	file := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png"
	image := Object{id = uid("i"), kind = .image, w = 10, h = 10, props = Image_Props{file, 10, 10, "", nil}}

	double.image_outcome = .missing
	_, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-1", image))
	testing.expect_value(t, rejection, Op_Rejection.unknown_image)

	double.image_outcome = .failed
	seq, _, failed := submit_op(&chambers, chamber.id, client, add_op("op-2", image))
	testing.expect_value(t, failed, Op_Rejection.storage_failed)
	testing.expect(t, seq == nil)
	testing.expect_value(t, chamber.seq, i64(0))
	testing.expect_value(t, len(double.appended), 0)

	double.image_outcome = .found
	_, _, accepted := submit_op(&chambers, chamber.id, client, add_op("op-2", image))
	testing.expect_value(t, accepted, Op_Rejection.none)
}

@(test)
rooms_take_no_room_parent_and_structural_kinds_no_rotation :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := Object{id = uid("hall"), kind = .room, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect}}
	_, _, accepted := submit_op(&chambers, chamber.id, client, add_op("op-1", hall))
	testing.expect_value(t, accepted, Op_Rejection.none)

	hut := Object{id = uid("hut"), kind = .room, parent = uid("hall"), w = 4, h = 4, props = Room_Props{color = "#d9d2c3", shape = .rect}}
	_, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-2", hut))
	testing.expect_value(t, rejection, Op_Rejection.invalid_parent)

	rope := test_line(uid("rope"), 0, 0, Free_End{0, 0}, Free_End{1, 1})
	rope.parent = uid("hall")
	_, _, rejection = submit_op(&chambers, chamber.id, client, add_op("op-3", rope))
	testing.expect_value(t, rejection, Op_Rejection.none)

	_, _, rejection = submit_op(&chambers, chamber.id, client, Op{op_id = "op-4", type = .update, id = uid("hall"), kind = .room, patch = Object_Patch{rot = 45.0}})
	testing.expect_value(t, rejection, Op_Rejection.rotation_not_allowed)

	gate := Object{id = uid("gate"), kind = .poi, parent = uid("hall"), w = 10, h = 10, rot = 90, props = Poi_Props{shape = .rect, color = "#c9a66b"}}
	_, _, rejection = submit_op(&chambers, chamber.id, client, add_op("op-5", gate))
	testing.expect_value(t, rejection, Op_Rejection.rotation_not_allowed)

	gate.rot = 0
	_, _, rejection = submit_op(&chambers, chamber.id, client, add_op("op-6", gate))
	testing.expect_value(t, rejection, Op_Rejection.none)
}

@(test)
a_reparent_patch_needs_both_coordinates :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	_, _, accepted := submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("n"))))
	testing.expect_value(t, accepted, Op_Rejection.none)

	_, _, rejection := submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .update, id = uid("n"), kind = .note, patch = Object_Patch{parent = "", x = 1.0}})
	testing.expect_value(t, rejection, Op_Rejection.parent_without_coordinates)

	_, _, rejection = submit_op(&chambers, chamber.id, client, Op{op_id = "op-3", type = .update, id = uid("n"), kind = .note, patch = Object_Patch{parent = "", x = 1.0, y = 2.0}})
	testing.expect_value(t, rejection, Op_Rejection.none)
}

@(test)
a_room_delete_removes_its_children_and_frees_their_line_ends :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := Object{id = uid("hall"), kind = .room, x = 100, y = 100, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect}}
	scrap := test_note(uid("scrap"), 5, 6)
	scrap.parent = uid("hall")
	scrap.w, scrap.h = 10, 10
	rope := test_line(uid("rope"), 10, 20, Attached_End{uid("hall")}, Attached_End{uid("scrap")})
	bystander := test_note(uid("bystander"))

	for object in ([]Object{hall, scrap, rope, bystander}) {
		submit_op(&chambers, chamber.id, client, add_op(object.id, object))
	}
	submit_op(&chambers, chamber.id, client, Op{op_id = "op-delete", type = .delete, id = uid("hall")})

	testing.expect(t, uid("hall") not_in chamber.objects)
	testing.expect(t, uid("scrap") not_in chamber.objects)

	ends := chamber.objects[uid("rope")].props.(Line_Props).points
	testing.expect_value(t, ends[0].(Free_End), Free_End{110, 90})
	testing.expect_value(t, ends[1].(Free_End), Free_End{100, 91})

	applied, change := double.appended[4], double.changes[4]
	testing.expect_value(t, len(applied.op.deleted), 1)
	testing.expect_value(t, applied.op.deleted[0], uid("scrap"))
	testing.expect_value(t, len(applied.effects), 1)
	testing.expect_value(t, applied.effects[0].id, uid("rope"))
	testing.expect_value(t, applied.effects[0].change.(Line_Conversion).points[0].(Free_End), Free_End{110, 90})
	testing.expect_value(t, applied.effects[0].change.(Line_Conversion).points[1].(Free_End), Free_End{100, 91})

	testing.expect_value(t, len(change.upserted), 1)
	testing.expect_value(t, change.upserted[0].id, uid("rope"))
	testing.expect_value(t, len(change.removed), 2)
	testing.expect_value(t, change.removed[0], uid("hall"))
	testing.expect_value(t, change.removed[1], uid("scrap"))
}

@(test)
a_child_delete_frees_attached_ends_at_its_world_center :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := Object{id = uid("hall"), kind = .room, x = 100, y = 100, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect}}
	scrap := test_note(uid("scrap"), 5, 6)
	scrap.parent = uid("hall")
	scrap.w, scrap.h = 10, 10
	rope := test_line(uid("rope"), 10, 20, Free_End{0, 0}, Attached_End{uid("scrap")})
	(&rope.props.(Line_Props)).bends = slice.clone([]Line_Bend{{50, 140}}, context.temp_allocator)

	for object in ([]Object{hall, scrap, rope}) {
		submit_op(&chambers, chamber.id, client, add_op(object.id, object))
	}
	submit_op(&chambers, chamber.id, client, Op{op_id = "op-delete", type = .delete, id = uid("scrap")})

	testing.expect_value(t, chamber.objects[uid("rope")].props.(Line_Props).points[1].(Free_End), Free_End{100, 91})
	testing.expect_value(t, len(double.appended[3].effects), 1)
	testing.expect_value(t, double.appended[3].effects[0].change.(Line_Conversion).points[1].(Free_End), Free_End{100, 91})
	testing.expect_value(t, chamber.objects[uid("rope")].props.(Line_Props).bends[0], Line_Bend{50, 140})
}

@(test)
a_room_delete_converts_no_end_of_a_line_it_removes :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := Object{id = uid("hall"), kind = .room, x = 100, y = 100, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect}}
	scrap := test_note(uid("scrap"), 5, 6)
	scrap.parent = uid("hall")
	scrap.w, scrap.h = 10, 10
	rope := test_line(uid("rope"), 2, 2, Free_End{0, 0}, Attached_End{uid("scrap")})
	rope.parent = uid("hall")

	for object in ([]Object{hall, scrap, rope}) {
		submit_op(&chambers, chamber.id, client, add_op(object.id, object))
	}
	submit_op(&chambers, chamber.id, client, Op{op_id = "op-delete", type = .delete, id = uid("hall")})

	testing.expect_value(t, len(chamber.objects), 0)
	testing.expect_value(t, len(double.appended[3].op.deleted), 2)
	testing.expect_value(t, len(double.appended[3].effects), 0)
}

@(test)
a_delete_frees_a_child_line_end_against_its_world_anchor :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := Object{id = uid("hall"), kind = .room, x = 100, y = 100, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect}}
	scrap := test_note(uid("scrap"), 120, 105)
	scrap.w, scrap.h = 10, 10
	rope := test_line(uid("rope"), 2, 2, Free_End{0, 0}, Attached_End{uid("scrap")})
	rope.parent = uid("hall")

	for object in ([]Object{hall, scrap, rope}) {
		submit_op(&chambers, chamber.id, client, add_op(object.id, object))
	}
	submit_op(&chambers, chamber.id, client, Op{op_id = "op-delete", type = .delete, id = uid("scrap")})

	testing.expect_value(t, chamber.objects[uid("rope")].props.(Line_Props).points[1].(Free_End), Free_End{23, 8})
}

@(test)
an_update_carries_no_effects :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := Object{id = uid("hall"), kind = .room, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect}}
	submit_op(&chambers, chamber.id, client, add_op("op-1", hall))
	submit_op(&chambers, chamber.id, client, add_op("op-2", test_line(uid("rope"), 0, 0, Free_End{0, 0}, Attached_End{uid("hall")})))
	submit_op(&chambers, chamber.id, client, Op{op_id = "op-3", type = .update, id = uid("hall"), kind = .room, patch = Object_Patch{x = 5.0, w = 80.0}})

	testing.expect_value(t, len(double.appended[2].effects), 0)
	testing.expect_value(t, len(double.changes[2].upserted), 1)
	testing.expect_value(t, chamber.objects[uid("rope")].props.(Line_Props).points[1].(Attached_End).object, uid("hall"))
}

@(test)
a_delete_without_children_or_attached_ends_has_no_effects :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"))))
	submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .delete, id = uid("a")})

	testing.expect_value(t, len(double.appended[1].effects), 0)
	testing.expect_value(t, len(double.changes[1].upserted), 0)
}

@(test)
a_color_is_a_hash_and_six_hex_digits :: proc(t: ^testing.T) {
	for color in ([]string{"#000000", "#ffd966", "#FFD966", "#aBc123"}) {
		testing.expectf(t, valid_color(color), "%q rejected", color)
	}

	for color in ([]string{"", "red", "#abc", "#12345g", "#1234567", "123456", " #123456", "#123456 ", "#12345é", "#éé", "#ééé", "#1234567\x00", "url(http://example.test/x.png)"}) {
		testing.expectf(t, !valid_color(color), "%q accepted", color)
	}
}

@(test)
an_added_object_needs_a_canonical_lowercase_uuid_for_its_id :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	malformed := []string {
		"",
		"a",
		"0F8FAD5B-D9CB-469F-A165-70867728950E",
		"0f8fad5bd9cb469fa16570867728950e",
		"{0f8fad5b-d9cb-469f-a165-70867728950e}",
		"0f8fad5b-d9cb-469f-a165-70867728950e-0f8fad5bd9cb469fa16570867728",
		"0f8fad5b-d9cb-469f-a165-70867728950",
		"0f8fad5b-d9cb-469f-a165-70867728950g",
		"0f8fad5bd-9cb-469f-a165-70867728950e",
	}

	for id in malformed {
		_, _, rejection := submit_op(&chambers, chamber.id, client, add_op(uid("op"), test_note(id)))
		testing.expect_value(t, rejection, Op_Rejection.invalid_payload)

		_, _, in_batch := submit_op(&chambers, chamber.id, client, batch_op(uid("batch"), add_op("", test_note(uid("fine"))), add_op("", test_note(id))))
		testing.expect_value(t, in_batch, Op_Rejection.invalid_payload)
	}

	testing.expect_value(t, len(chamber.objects), 0)

	for id in ([]string{"01937a4c-5e2b-7c3d-9a1f-2b3c4d5e6f70", "00000000-0000-0000-0000-000000000000"}) {
		_, _, rejection := submit_op(&chambers, chamber.id, client, add_op(id, test_note(id)))
		testing.expect_value(t, rejection, Op_Rejection.none)
	}
}

@(test)
an_object_stored_under_another_id_is_still_referred_to_by_it :: proc(t: ^testing.T) {
	double: Storage_Double
	double.projected = []Object{test_room("hall", 0, 0), parented_note("scrap", "hall", 1, 1)}
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	_, _, moved := submit_op(&chambers, chamber.id, client, Op{op_id = "op-1", type = .update, id = "scrap", kind = .note, patch = Object_Patch{x = 9}})
	_, _, child := submit_op(&chambers, chamber.id, client, add_op("op-2", parented_note(uid("child"), "hall", 2, 2)))
	removed, _, deleted := submit_op(&chambers, chamber.id, client, Op{op_id = "op-3", type = .delete, id = "scrap"})
	_, _, reverted := submit_op(&chambers, chamber.id, client, Op{op_id = "op-4", type = .revert, reverted_seq = removed.?})

	testing.expect_value(t, moved, Op_Rejection.none)
	testing.expect_value(t, child, Op_Rejection.none)
	testing.expect_value(t, deleted, Op_Rejection.none)
	testing.expect_value(t, reverted, Op_Rejection.none)
	testing.expect(t, "scrap" in chamber.objects)
	testing.expect_value(t, chamber.objects["scrap"].x, 9)
}

@(test)
text_with_a_control_character_is_refused_but_tabs_and_line_feeds_stay :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	for text, index in ([]string{"a\x00b", "a\rb", "a\x1bb", "a\x7fb", "a\u0085b", "a\u009fb", "a\u2028b", "a\u2029b"}) {
		note := test_note(uid(fmt.tprintf("n-%d", index)))
		note.props = Note_Props{text = text, color = "#ff0000", size = 12, wrap = true}
		_, _, rejection := submit_op(&chambers, chamber.id, client, add_op(fmt.tprintf("op-%d", index), note))

		testing.expect_value(t, rejection, Op_Rejection.invalid_payload)
	}

	kept := test_note(uid("kept"))
	kept.props = Note_Props{text = "a\tb\nc", color = "#ff0000", size = 12, wrap = true}
	_, _, accepted := submit_op(&chambers, chamber.id, client, add_op("op-kept", kept))
	testing.expect_value(t, accepted, Op_Rejection.none)

	_, _, changed := submit_op(&chambers, chamber.id, client, Op{op_id = "op-up", type = .update, id = uid("kept"), kind = .note, patch = Object_Patch{props = Note_Props{text = "x\x01", color = "#ff0000", size = 12, wrap = true}}})
	testing.expect_value(t, changed, Op_Rejection.invalid_payload)
}

@(test)
a_label_with_a_control_character_is_refused :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	room := test_room(uid("hall"), 100, 100)
	props := room.props.(Room_Props)
	props.label = "Ha\x07ll"
	room.props = props
	_, _, refused := submit_op(&chambers, chamber.id, client, add_op("op-1", room))
	testing.expect_value(t, refused, Op_Rejection.invalid_payload)

	props.label = "Ha\tl\nl"
	room.props = props
	_, _, accepted := submit_op(&chambers, chamber.id, client, add_op("op-2", room))
	testing.expect_value(t, accepted, Op_Rejection.none)
}

@(test)
an_op_id_with_a_control_character_is_refused :: proc(t: ^testing.T) {
	for op_id in ([]string{"a\tb", "a\nb", "a\x00b", "a\x7fb", "a\u0085b", "a\u2028b", "a\u2029b"}) {
		testing.expect(t, !valid_op_id(op_id))
	}

	testing.expect(t, valid_op_id("op-1 é"))
}

@(test)
a_revert_puts_back_text_stored_with_control_characters :: proc(t: ^testing.T) {
	double: Storage_Double
	noisy := test_note("noisy")
	noisy.props = Note_Props{text = "a\x01b\u2028", color = "#ff0000", size = 12, wrap = true}
	double.projected = []Object{noisy}
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	removed, _, deleted := submit_op(&chambers, chamber.id, client, Op{op_id = "op-1", type = .delete, id = "noisy"})
	_, _, reverted := submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .revert, reverted_seq = removed.?})

	testing.expect_value(t, deleted, Op_Rejection.none)
	testing.expect_value(t, reverted, Op_Rejection.none)
	testing.expect(t, "noisy" in chamber.objects)
}
