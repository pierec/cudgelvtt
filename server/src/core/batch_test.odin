package core

import "core:testing"

batch_op :: proc(op_id: string, ops: ..Op) -> Op {
	return Op{op_id = op_id, type = .batch, ops = ops}
}

test_room :: proc(id: string, x, y: f64) -> Object {
	return Object{id = id, kind = .room, x = x, y = y, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect}}
}

@(test)
a_batch_applies_its_ops_in_order_as_one_seq :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	scrap := test_note("scrap", 5, 6)
	scrap.parent = "hall"
	batch := batch_op("b-1", add_op("", test_room("hall", 100, 100)), add_op("", scrap), Op{type = .update, id = "scrap", kind = .note, patch = Object_Patch{x = 7}})

	seq, rejection := submit_op(&chambers, chamber, client, batch)

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(1))
	testing.expect_value(t, chamber.objects["scrap"].parent, "hall")
	testing.expect_value(t, chamber.objects["scrap"].x, 7)
	testing.expect_value(t, chamber.objects["hall"].z, 1)
	testing.expect_value(t, chamber.objects["scrap"].z, 2)

	applied := double.appended[0].op
	testing.expect_value(t, len(double.appended), 1)
	testing.expect_value(t, applied.type, Op_Type.batch)
	testing.expect_value(t, len(applied.ops), 3)
	testing.expect_value(t, applied.ops[1].object.?.z, 2)
	testing.expect_value(t, applied.ops[1].object.?.x, 5)
	testing.expect(t, !applied.ops[1].assign_z)

	change := double.changes[0]
	testing.expect_value(t, len(change.upserted), 2)
	testing.expect_value(t, change.upserted[0].id, "hall")
	testing.expect_value(t, change.upserted[1].x, 7)
	testing.expect_value(t, len(change.removed), 0)
}

@(test)
a_rejected_op_puts_the_whole_batch_back :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := test_room("hall", 100, 100)
	scrap := test_note("scrap", 5, 6)
	scrap.parent = "hall"
	rope := test_line("rope", 0, 0, Attached_End{"hall"}, Free_End{1, 1})
	for object in ([]Object{hall, scrap, rope, test_note("stool")}) {
		submit_op(&chambers, chamber, client, add_op(object.id, object))
	}
	bytes_before := chamber.object_bytes

	orphan := test_note("orphan")
	orphan.parent = "nowhere"
	batch := batch_op("b-1", Op{type = .delete, id = "hall"}, Op{type = .update, id = "stool", kind = .note, patch = Object_Patch{x = 50}}, add_op("", test_note("fresh")), add_op("", orphan))

	seq, rejection := submit_op(&chambers, chamber, client, batch)

	testing.expect(t, seq == nil)
	testing.expect_value(t, rejection, Op_Rejection.parent_not_room)
	testing.expect_value(t, chamber.seq, i64(4))
	testing.expect_value(t, len(double.appended), 4)
	testing.expect_value(t, len(chamber.objects), 4)
	testing.expect_value(t, chamber.objects["hall"].kind, Object_Kind.room)
	testing.expect_value(t, chamber.objects["scrap"].parent, "hall")
	testing.expect_value(t, chamber.objects["scrap"].x, 5)
	testing.expect_value(t, chamber.objects["rope"].props.(Line_Props).points[0].(Attached_End).object, "hall")
	testing.expect_value(t, chamber.objects["stool"].x, 1)
	testing.expect(t, "fresh" not_in chamber.objects)
	testing.expect_value(t, chamber.object_bytes, bytes_before)
}

@(test)
a_rejected_batch_is_not_remembered :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	orphan := test_note("orphan")
	orphan.parent = "nowhere"
	_, rejection := submit_op(&chambers, chamber, client, batch_op("b-1", add_op("", test_note("a")), add_op("", orphan)))
	testing.expect_value(t, rejection, Op_Rejection.parent_not_room)

	seq, retried := submit_op(&chambers, chamber, client, batch_op("b-1", add_op("", test_note("a"))))
	testing.expect_value(t, retried, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(1))

	again, _ := submit_op(&chambers, chamber, client, batch_op("b-1", add_op("", test_note("a"))))
	testing.expect_value(t, again.?, i64(1))
	testing.expect_value(t, len(double.appended), 1)
}

@(test)
a_batch_counts_each_add_against_the_object_quota :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.objects_per_chamber = 2
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_note("a")))
	_, rejection := submit_op(&chambers, chamber, client, batch_op("b-1", add_op("", test_note("b")), add_op("", test_note("c"))))

	testing.expect_value(t, rejection, Op_Rejection.object_quota_exceeded)
	testing.expect_value(t, len(chamber.objects), 1)
}

@(test)
a_batch_skips_ops_on_vanished_ids :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_note("scrap")))
	batch := batch_op("b-1", Op{type = .delete, id = "gone"}, Op{type = .update, id = "scrap", kind = .note, patch = Object_Patch{x = 30}}, Op{type = .update, id = "lost", kind = .note, patch = Object_Patch{x = 1}})

	seq, rejection := submit_op(&chambers, chamber, client, batch)

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(2))
	testing.expect_value(t, chamber.objects["scrap"].x, 30)

	applied := double.appended[1].op
	testing.expect_value(t, len(applied.ops), 1)
	testing.expect_value(t, applied.ops[0].id, "scrap")
}

@(test)
a_batch_of_only_vanished_ids_is_a_no_op :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	seq, rejection := submit_op(&chambers, chamber, client, batch_op("b-1", Op{type = .delete, id = "gone"}, Op{type = .delete, id = "lost"}))

	testing.expect(t, seq == nil)
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.seq, i64(0))
	testing.expect_value(t, len(double.appended), 0)
}

@(test)
each_delete_in_a_batch_carries_its_own_effects_and_deleted_ids :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	scrap := test_note("scrap", 5, 6)
	scrap.parent = "hall"
	for object in ([]Object{test_room("hall", 100, 100), scrap, test_note("stool")}) {
		submit_op(&chambers, chamber, client, add_op(object.id, object))
	}

	submit_op(&chambers, chamber, client, batch_op("b-1", Op{type = .delete, id = "hall"}, Op{type = .delete, id = "stool"}))

	applied := double.appended[3]
	testing.expect_value(t, len(applied.effects), 0)
	testing.expect_value(t, len(applied.op.ops[0].effects), 0)
	testing.expect_value(t, len(applied.op.ops[0].deleted), 1)
	testing.expect_value(t, applied.op.ops[0].deleted[0], "scrap")
	testing.expect_value(t, len(applied.op.ops[1].effects), 0)
	testing.expect_value(t, len(applied.op.ops[1].deleted), 0)

	change := double.changes[3]
	testing.expect_value(t, len(change.upserted), 0)
	testing.expect_value(t, len(change.removed), 3)
}

@(test)
an_object_added_and_deleted_in_one_batch_leaves_no_projection :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, batch_op("b-1", add_op("", test_note("a")), Op{type = .delete, id = "a"}))

	change := double.changes[0]
	testing.expect_value(t, len(chamber.objects), 0)
	testing.expect_value(t, len(double.appended[0].op.ops), 2)
	testing.expect_value(t, double.appended[0].op.ops[0].object.?.id, "a")
	testing.expect_value(t, len(change.upserted), 0)
	testing.expect_value(t, len(change.removed), 0)
}

@(test)
a_batch_holds_only_object_ops :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	invalid := []Op{batch_op("b-1"), batch_op("b-2", Op{type = .clear}), batch_op("b-3", Op{type = .meta, meta = Meta_Patch{name = "Hall"}}), batch_op("b-4", batch_op("", add_op("", test_note("a"))))}
	for batch in invalid {
		_, rejection := submit_op(&chambers, chamber, client, batch)
		testing.expect_value(t, rejection, Op_Rejection.invalid_payload)
	}

	testing.expect_value(t, chamber.seq, i64(0))
}
