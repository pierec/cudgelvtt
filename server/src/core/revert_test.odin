package core

import "core:mem"
import "core:strings"
import "core:testing"

revert_op :: proc(op_id: string, seq: Maybe(i64)) -> Op {
	return Op{op_id = op_id, type = .revert, reverted_seq = seq.? or_else 0}
}

move_op :: proc(op_id: string, id: string, x, y: f64) -> Op {
	return Op{op_id = op_id, type = .update, id = id, kind = .note, patch = Object_Patch{x = x, y = y}}
}

delete_op :: proc(op_id: string, id: string) -> Op {
	return Op{op_id = op_id, type = .delete, id = id}
}

@(private = "file")
last_applied :: proc(double: ^Storage_Double) -> Op {
	return double.appended[len(double.appended) - 1].op
}

@(test)
a_revert_puts_back_a_moved_object_as_one_op :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"), 1, 2)))
	moved, _, _ := submit_op(&chambers, chamber.id, client, move_op("op-2", uid("a"), 50, 60))
	seq, _, rejection := submit_op(&chambers, chamber.id, client, revert_op("op-3", moved))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(3))
	testing.expect_value(t, chamber.objects[uid("a")].x, 1)
	testing.expect_value(t, chamber.objects[uid("a")].y, 2)

	applied := last_applied(&double)
	testing.expect_value(t, applied.type, Op_Type.revert)
	testing.expect_value(t, applied.op_id, "op-3")
	testing.expect_value(t, applied.reverted_seq, i64(2))
	testing.expect_value(t, len(applied.ops), 1)
	testing.expect_value(t, applied.ops[0].type, Op_Type.update)
	testing.expect_value(t, applied.ops[0].kind, Object_Kind.note)
	testing.expect_value(t, applied.ops[0].patch.?.x.?, 1)
	testing.expect_value(t, applied.ops[0].patch.?.y.?, 2)
	testing.expect(t, applied.ops[0].patch.?.w == nil)
	testing.expect(t, applied.ops[0].patch.?.props == nil)
	testing.expect_value(t, double.changes[2].upserted[0].x, 1)
}

@(test)
a_reverted_room_delete_re_adds_the_room_and_children_and_reattaches_lines :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	for object in ([]Object{test_room(uid("hall"), 100, 100), parented_note(uid("scrap"), uid("hall"), 5, 6), test_line(uid("rope"), 300, 300, Free_End{0, 0}, Attached_End{uid("hall")})}) {
		submit_op(&chambers, chamber.id, client, add_op(object.id, object))
	}
	deleted, _, _ := submit_op(&chambers, chamber.id, client, delete_op("op-d", uid("hall")))

	_, _, rejection := submit_op(&chambers, chamber.id, client, revert_op("op-r", deleted))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.objects[uid("scrap")].parent, uid("hall"))
	testing.expect_value(t, chamber.objects[uid("rope")].props.(Line_Props).points[1], Line_End(Attached_End{uid("hall")}))
	expect_indexes_follow_objects(t, chamber)

	event := double.appended[len(double.appended) - 1]
	testing.expect_value(t, len(event.op.ops), 2)
	testing.expect_value(t, event.op.ops[0].object.?.id, uid("hall"))
	testing.expect_value(t, event.op.ops[1].object.?.id, uid("scrap"))
	testing.expect_value(t, len(event.effects), 1)
	testing.expect_value(t, event.effects[0].id, uid("rope"))
	testing.expect_value(t, event.effects[0].change.(Line_Conversion).points[1], Line_End(Attached_End{uid("hall")}))
}

@(test)
a_revert_waits_for_the_change_in_its_way_to_be_reverted :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"), 1, 2)))
	alices, _, _ := submit_op(&chambers, chamber.id, client, move_op("op-2", uid("a"), 50, 60))
	bobs, _, _ := submit_op(&chambers, chamber.id, client, move_op("op-3", uid("a"), 70, 80))

	_, _, superseded := submit_op(&chambers, chamber.id, client, revert_op("op-4", alices))
	testing.expect_value(t, superseded, Op_Rejection.revert_superseded)
	testing.expect_value(t, chamber.seq, i64(3))

	submit_op(&chambers, chamber.id, client, revert_op("op-5", bobs))
	_, _, rejection := submit_op(&chambers, chamber.id, client, revert_op("op-6", alices))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.objects[uid("a")].x, 1)
}

@(test)
a_revert_of_a_deleted_object_is_superseded :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"), 1, 2)))
	moved, _, _ := submit_op(&chambers, chamber.id, client, move_op("op-2", uid("a"), 50, 60))
	submit_op(&chambers, chamber.id, client, delete_op("op-3", uid("a")))

	_, _, rejection := submit_op(&chambers, chamber.id, client, revert_op("op-4", moved))

	testing.expect_value(t, rejection, Op_Rejection.revert_superseded)
	testing.expect(t, uid("a") not_in chamber.objects)
}

@(test)
reverting_a_revert_puts_the_op_back_and_lets_it_be_reverted_again :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"), 1, 2)))
	moved, _, _ := submit_op(&chambers, chamber.id, client, move_op("op-2", uid("a"), 50, 60))
	undone, _, _ := submit_op(&chambers, chamber.id, client, revert_op("op-3", moved))
	_, _, redone := submit_op(&chambers, chamber.id, client, revert_op("op-4", undone))

	testing.expect_value(t, redone, Op_Rejection.none)
	testing.expect_value(t, chamber.objects[uid("a")].x, 50)

	_, _, again := submit_op(&chambers, chamber.id, client, revert_op("op-5", moved))

	testing.expect_value(t, again, Op_Rejection.none)
	testing.expect_value(t, chamber.objects[uid("a")].x, 1)
}

@(test)
a_seq_without_a_record_has_expired :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	renamed, _, _ := submit_op(&chambers, chamber.id, client, meta_op("op-1"))

	_, _, of_meta := submit_op(&chambers, chamber.id, client, revert_op("op-2", renamed))
	_, _, of_future := submit_op(&chambers, chamber.id, client, revert_op("op-3", 2))

	testing.expect_value(t, of_meta, Op_Rejection.revert_expired)
	testing.expect_value(t, of_future, Op_Rejection.revert_expired)
	testing.expect_value(t, chamber.seq, i64(1))
}

@(test)
a_revert_removing_a_room_takes_its_children_and_frees_lines_to_it :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	added, _, _ := submit_op(&chambers, chamber.id, client, add_op("op-1", test_room(uid("hall"), 100, 100)))
	submit_op(&chambers, chamber.id, client, add_op("op-2", parented_note(uid("scrap"), uid("hall"), 5, 6)))
	submit_op(&chambers, chamber.id, client, add_op("op-3", test_line(uid("rope"), 300, 300, Free_End{0, 0}, Attached_End{uid("hall")})))

	_, _, rejection := submit_op(&chambers, chamber.id, client, revert_op("op-4", added))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect(t, uid("hall") not_in chamber.objects)
	testing.expect(t, uid("scrap") not_in chamber.objects)
	_, freed := chamber.objects[uid("rope")].props.(Line_Props).points[1].(Free_End)
	testing.expect(t, freed)
	expect_indexes_follow_objects(t, chamber)

	applied := last_applied(&double)
	testing.expect_value(t, len(applied.ops), 1)
	testing.expect_value(t, applied.ops[0].type, Op_Type.delete)
	testing.expect_value(t, applied.ops[0].deleted[0], uid("scrap"))
	testing.expect_value(t, applied.ops[0].effects[0].id, uid("rope"))
}

@(test)
a_revert_removes_its_lines_before_what_they_attach_to :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	gate := Object{id = uid("gate"), kind = .poi, w = 10, h = 10, props = Poi_Props{shape = .rect, color = "#000000"}}
	pole := gate
	pole.id = uid("pole")
	submit_op(&chambers, chamber.id, client, add_op("op-1", gate))
	added, _, _ := submit_op(&chambers, chamber.id, client, batch_op("op-2", add_op("", pole), add_op("", test_line(uid("a-rope"), 0, 0, Attached_End{uid("gate")}, Attached_End{uid("pole")}))))

	_, _, rejection := submit_op(&chambers, chamber.id, client, revert_op("op-3", added))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, len(chamber.objects), 1)

	applied := last_applied(&double)
	testing.expect_value(t, len(applied.ops), 2)
	testing.expect_value(t, applied.ops[0].id, uid("a-rope"))
	testing.expect_value(t, applied.ops[1].id, uid("pole"))
	testing.expect_value(t, len(applied.ops[1].effects), 0)
}

@(test)
reverting_a_room_drawn_around_an_object_leaves_the_object :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("scrap"), 110, 110)))
	drawn, _, _ := submit_op(&chambers, chamber.id, client, batch_op("op-2", add_op("", test_room(uid("hall"), 100, 100)), Op{type = .update, id = uid("scrap"), kind = .note, patch = Object_Patch{parent = uid("hall"), x = 10, y = 10}}))

	_, _, rejection := submit_op(&chambers, chamber.id, client, revert_op("op-3", drawn))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect(t, uid("hall") not_in chamber.objects)
	testing.expect_value(t, chamber.objects[uid("scrap")].parent, "")
	testing.expect_value(t, chamber.objects[uid("scrap")].x, 110)

	applied := last_applied(&double)
	testing.expect_value(t, len(applied.ops), 2)
	testing.expect_value(t, applied.ops[0].patch.?.parent.?, "")
	testing.expect_value(t, applied.ops[0].patch.?.x.?, 110)
	testing.expect_value(t, applied.ops[1].type, Op_Type.delete)
	testing.expect_value(t, len(applied.ops[1].deleted), 0)
}

@(test)
a_revert_that_would_change_a_kind_is_refused :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", Object{id = uid("gate"), kind = .poi, w = 10, h = 10, props = Poi_Props{shape = .rect, color = "#000000"}}))
	swapped, _, _ := submit_op(&chambers, chamber.id, client, batch_op("op-2", delete_op("", uid("gate")), add_op("", test_note(uid("gate")))))

	_, _, rejection := submit_op(&chambers, chamber.id, client, revert_op("op-3", swapped))

	testing.expect_value(t, rejection, Op_Rejection.kind_mismatch)
	testing.expect_value(t, chamber.objects[uid("gate")].kind, Object_Kind.note)
	testing.expect_value(t, chamber.seq, i64(2))
}

@(test)
a_revert_is_validated_against_the_objects_it_leaves :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_room(uid("hall"), 100, 100)))
	submit_op(&chambers, chamber.id, client, add_op("op-2", parented_note(uid("scrap"), uid("hall"), 5, 6)))
	moved_out, _, _ := submit_op(&chambers, chamber.id, client, Op{op_id = "op-3", type = .update, id = uid("scrap"), kind = .note, patch = Object_Patch{parent = "", x = 300, y = 300}})
	submit_op(&chambers, chamber.id, client, delete_op("op-4", uid("hall")))
	bytes_before := chamber.object_bytes

	_, _, rejection := submit_op(&chambers, chamber.id, client, revert_op("op-5", moved_out))

	testing.expect_value(t, rejection, Op_Rejection.parent_not_container)
	testing.expect_value(t, chamber.objects[uid("scrap")].parent, "")
	testing.expect_value(t, chamber.object_bytes, bytes_before)
	testing.expect_value(t, chamber.seq, i64(4))
	expect_indexes_follow_objects(t, chamber)
}

@(test)
the_object_quota_judges_a_revert_by_what_it_leaves :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.objects_per_chamber = 2
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("old"))))
	submit_op(&chambers, chamber.id, client, add_op("op-2", test_note(uid("keep"))))
	swapped, _, _ := submit_op(&chambers, chamber.id, client, batch_op("op-3", delete_op("", uid("old")), add_op("", test_note(uid("new")))))

	_, _, swap := submit_op(&chambers, chamber.id, client, revert_op("op-4", swapped))
	testing.expect_value(t, swap, Op_Rejection.none)
	testing.expect(t, uid("old") in chamber.objects)

	removed, _, _ := submit_op(&chambers, chamber.id, client, delete_op("op-5", uid("old")))
	submit_op(&chambers, chamber.id, client, add_op("op-6", test_note(uid("late"))))
	_, _, grow := submit_op(&chambers, chamber.id, client, revert_op("op-7", removed))

	testing.expect_value(t, grow, Op_Rejection.object_quota_exceeded)
	testing.expect(t, uid("old") not_in chamber.objects)
}

@(test)
the_oldest_revert_records_go_past_the_revert_quota :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	add_record_bytes := 2 * OBJECT_ALLOWANCE_BYTES + len(uid("a"))
	chambers.quotas.revert_bytes = 3 * add_record_bytes
	chamber, client := op_chamber(t, &double, &chambers)

	for id in ([]string{uid("a"), uid("b"), uid("c"), uid("d")}) {
		submit_op(&chambers, chamber.id, client, add_op(id, test_note(id)))
	}

	testing.expect_value(t, len(chamber.reverts.held), 3)
	testing.expect_value(t, chamber.reverts.bytes, 3 * add_record_bytes)
	testing.expect(t, uid("a") not_in chamber.reverts.reflections)

	_, _, oldest := submit_op(&chambers, chamber.id, client, revert_op("r-1", 1))
	_, _, kept := submit_op(&chambers, chamber.id, client, revert_op("r-2", 2))

	testing.expect_value(t, oldest, Op_Rejection.revert_expired)
	testing.expect_value(t, kept, Op_Rejection.none)
}

@(test)
a_record_over_the_revert_quota_drops_every_record :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.revert_bytes = 4096
	chamber, client := op_chamber(t, &double, &chambers)

	tome := test_note(uid("tome"))
	tome.props = Note_Props{text = strings.repeat("x", 6000, context.temp_allocator), color = "#ff0000", size = 12}
	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("scrap"))))
	submit_op(&chambers, chamber.id, client, add_op("op-2", tome))
	deleted, _, _ := submit_op(&chambers, chamber.id, client, delete_op("op-3", uid("tome")))

	testing.expect_value(t, len(chamber.reverts.held), 0)
	testing.expect_value(t, len(chamber.reverts.reflections), 0)
	testing.expect_value(t, chamber.reverts.bytes, 0)

	_, _, rejection := submit_op(&chambers, chamber.id, client, revert_op("op-4", deleted))
	testing.expect_value(t, rejection, Op_Rejection.revert_expired)
}

@(test)
revert_records_count_toward_the_estimated_bytes_and_not_the_state :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	tome := test_note(uid("tome"))
	tome.props = Note_Props{text = strings.repeat("x", 10000, context.temp_allocator), color = "#ff0000", size = 12}
	submit_op(&chambers, chamber.id, client, add_op("op-1", tome))
	submit_op(&chambers, chamber.id, client, delete_op("op-2", uid("tome")))

	testing.expect_value(t, chamber.object_bytes, 0)
	testing.expect(t, chamber.reverts.bytes > 10000)
	testing.expect(t, estimated_bytes(chamber) >= chamber.reverts.bytes)
}

@(test)
an_unloaded_chamber_frees_its_revert_records :: proc(t: ^testing.T) {
	tracking: mem.Tracking_Allocator
	mem.tracking_allocator_init(&tracking, context.allocator)
	defer mem.tracking_allocator_destroy(&tracking)

	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.allocator = mem.tracking_allocator(&tracking)
	idle_chamber(t, &double, &chambers, "CHAMBER2")
	chamber, _ := ensure_chamber_loaded(&chambers, "CHAMBER2")
	client := Client{"CHAMBER2", "a", "A"}

	for object in ([]Object{test_room(uid("hall"), 100, 100), parented_note(uid("scrap"), uid("hall"), 5, 6), test_line(uid("rope"), 300, 300, Free_End{0, 0}, Attached_End{uid("hall")}), test_note(uid("a"))}) {
		submit_op(&chambers, chamber.id, client, add_op(object.id, object))
	}
	moved, _, _ := submit_op(&chambers, chamber.id, client, move_op("op-m", uid("a"), 50, 60))
	undone, _, _ := submit_op(&chambers, chamber.id, client, revert_op("op-u", moved))
	submit_op(&chambers, chamber.id, client, revert_op("op-r", undone))
	deleted, _, _ := submit_op(&chambers, chamber.id, client, delete_op("op-d", uid("hall")))
	_, _, rejection := submit_op(&chambers, chamber.id, client, revert_op("op-x", deleted))
	testing.expect_value(t, rejection, Op_Rejection.none)

	chambers.quotas.revert_bytes = OBJECT_ALLOWANCE_BYTES
	submit_op(&chambers, chamber.id, client, add_op("op-late", test_note(uid("late"))))
	testing.expect_value(t, len(chamber.reverts.held), 0)

	pass_time(TEST_IDLE_UNLOAD)
	sweep_chambers(&chambers)

	testing.expect(t, "CHAMBER2" not_in chambers.loaded)
	testing.expect_value(t, len(tracking.allocation_map), 0)
}

@(test)
a_record_weighs_what_it_holds :: proc(t: ^testing.T) {
	note := test_note(uid("scrap"))
	held := []Reverted_Object{{id = uid("scrap"), before = note}, {id = uid("new")}}

	testing.expect_value(t, revert_record_bytes(held), OBJECT_ALLOWANCE_BYTES + object_bytes(note) + OBJECT_ALLOWANCE_BYTES + len(uid("new")))
}
