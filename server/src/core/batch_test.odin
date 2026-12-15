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

	scrap := test_note(uid("scrap"), 5, 6)
	scrap.parent = uid("hall")
	batch := batch_op("b-1", add_op("", test_room(uid("hall"), 100, 100)), add_op("", scrap), Op{type = .update, id = uid("scrap"), kind = .note, patch = Object_Patch{x = 7}})

	seq, _, rejection := submit_op(&chambers, chamber.id, client, batch)

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(1))
	testing.expect_value(t, chamber.objects[uid("scrap")].parent, uid("hall"))
	testing.expect_value(t, chamber.objects[uid("scrap")].x, 7)
	testing.expect_value(t, chamber.objects[uid("hall")].z, 1)
	testing.expect_value(t, chamber.objects[uid("scrap")].z, 2)

	applied := double.appended[0].op
	testing.expect_value(t, len(double.appended), 1)
	testing.expect_value(t, applied.type, Op_Type.batch)
	testing.expect_value(t, len(applied.ops), 3)
	testing.expect_value(t, applied.ops[1].object.?.z, 2)
	testing.expect_value(t, applied.ops[1].object.?.x, 5)
	testing.expect(t, !applied.ops[1].assign_z)

	change := double.changes[0]
	testing.expect_value(t, len(change.upserted), 2)
	testing.expect_value(t, change.upserted[0].id, uid("hall"))
	testing.expect_value(t, change.upserted[1].x, 7)
	testing.expect_value(t, len(change.removed), 0)
}

@(test)
a_rejected_op_puts_the_whole_batch_back :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := test_room(uid("hall"), 100, 100)
	scrap := test_note(uid("scrap"), 5, 6)
	scrap.parent = uid("hall")
	rope := test_line(uid("rope"), 0, 0, Attached_End{uid("hall")}, Free_End{1, 1})
	for object in ([]Object{hall, scrap, rope, test_note(uid("stool"))}) {
		submit_op(&chambers, chamber.id, client, add_op(object.id, object))
	}
	bytes_before := chamber.object_bytes

	orphan := test_note(uid("orphan"))
	orphan.parent = "nowhere"
	batch := batch_op("b-1", Op{type = .delete, id = uid("hall")}, Op{type = .update, id = uid("stool"), kind = .note, patch = Object_Patch{x = 50}}, add_op("", test_note(uid("fresh"))), add_op("", orphan))

	seq, _, rejection := submit_op(&chambers, chamber.id, client, batch)

	testing.expect(t, seq == nil)
	testing.expect_value(t, rejection, Op_Rejection.parent_not_container)
	testing.expect_value(t, chamber.seq, i64(4))
	testing.expect_value(t, len(double.appended), 4)
	testing.expect_value(t, len(chamber.objects), 4)
	testing.expect_value(t, chamber.objects[uid("hall")].kind, Object_Kind.room)
	testing.expect_value(t, chamber.objects[uid("scrap")].parent, uid("hall"))
	testing.expect_value(t, chamber.objects[uid("scrap")].x, 5)
	testing.expect_value(t, chamber.objects[uid("rope")].props.(Line_Props).points[0].(Attached_End).object, uid("hall"))
	testing.expect_value(t, chamber.objects[uid("stool")].x, 1)
	testing.expect(t, uid("fresh") not_in chamber.objects)
	testing.expect_value(t, chamber.object_bytes, bytes_before)
}

@(test)
a_rejected_batch_is_not_remembered :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	orphan := test_note(uid("orphan"))
	orphan.parent = "nowhere"
	_, _, rejection := submit_op(&chambers, chamber.id, client, batch_op("b-1", add_op("", test_note(uid("a"))), add_op("", orphan)))
	testing.expect_value(t, rejection, Op_Rejection.parent_not_container)

	seq, _, retried := submit_op(&chambers, chamber.id, client, batch_op("b-1", add_op("", test_note(uid("a")))))
	testing.expect_value(t, retried, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(1))

	again, _, _ := submit_op(&chambers, chamber.id, client, batch_op("b-1", add_op("", test_note(uid("a")))))
	testing.expect_value(t, again.?, i64(1))
	testing.expect_value(t, len(double.appended), 1)
}

@(test)
a_batch_counts_each_add_against_the_object_quota :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.objects_per_chamber = 2
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"))))
	_, _, rejection := submit_op(&chambers, chamber.id, client, batch_op("b-1", add_op("", test_note(uid("b"))), add_op("", test_note(uid("c")))))

	testing.expect_value(t, rejection, Op_Rejection.object_quota_exceeded)
	testing.expect_value(t, len(chamber.objects), 1)
}

@(test)
a_batch_skips_ops_on_vanished_ids :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("scrap"))))
	batch := batch_op("b-1", Op{type = .delete, id = uid("gone")}, Op{type = .update, id = uid("scrap"), kind = .note, patch = Object_Patch{x = 30}}, Op{type = .update, id = uid("lost"), kind = .note, patch = Object_Patch{x = 1}})

	seq, _, rejection := submit_op(&chambers, chamber.id, client, batch)

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(2))
	testing.expect_value(t, chamber.objects[uid("scrap")].x, 30)

	applied := double.appended[1].op
	testing.expect_value(t, len(applied.ops), 1)
	testing.expect_value(t, applied.ops[0].id, uid("scrap"))
}

@(test)
a_batch_of_only_vanished_ids_is_a_no_op :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	seq, _, rejection := submit_op(&chambers, chamber.id, client, batch_op("b-1", Op{type = .delete, id = uid("gone")}, Op{type = .delete, id = uid("lost")}))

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

	scrap := test_note(uid("scrap"), 5, 6)
	scrap.parent = uid("hall")
	for object in ([]Object{test_room(uid("hall"), 100, 100), scrap, test_note(uid("stool"))}) {
		submit_op(&chambers, chamber.id, client, add_op(object.id, object))
	}

	submit_op(&chambers, chamber.id, client, batch_op("b-1", Op{type = .delete, id = uid("hall")}, Op{type = .delete, id = uid("stool")}))

	applied := double.appended[3]
	testing.expect_value(t, len(applied.effects), 0)
	testing.expect_value(t, len(applied.op.ops[0].effects), 0)
	testing.expect_value(t, len(applied.op.ops[0].deleted), 1)
	testing.expect_value(t, applied.op.ops[0].deleted[0], uid("scrap"))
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

	submit_op(&chambers, chamber.id, client, batch_op("b-1", add_op("", test_note(uid("a"))), Op{type = .delete, id = uid("a")}))

	change := double.changes[0]
	testing.expect_value(t, len(chamber.objects), 0)
	testing.expect_value(t, len(double.appended[0].op.ops), 2)
	testing.expect_value(t, double.appended[0].op.ops[0].object.?.id, uid("a"))
	testing.expect_value(t, len(change.upserted), 0)
	testing.expect_value(t, len(change.removed), 0)
}

@(test)
a_batch_holds_only_object_ops :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	invalid := []Op{batch_op("b-1"), batch_op("b-2", Op{type = .meta, meta = Meta_Patch{name = "Hall"}}), batch_op("b-3", batch_op("", add_op("", test_note(uid("a")))))}
	for batch in invalid {
		_, _, rejection := submit_op(&chambers, chamber.id, client, batch)
		testing.expect_value(t, rejection, Op_Rejection.invalid_payload)
	}

	testing.expect_value(t, chamber.seq, i64(0))
}
