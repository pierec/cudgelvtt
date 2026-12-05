package core

import "core:testing"

test_frame :: proc(id: string, x: f64 = 0, y: f64 = 0) -> Object {
	return Object{id = id, kind = .frame, x = x, y = y, w = 100, h = 80, props = Frame_Props{weight = .fine, dash = .dashed, color = "#4a4036", label = "Keep"}}
}

framed_room :: proc(id: string, parent: string = "", x: f64 = 0, y: f64 = 0) -> Object {
	return Object{id = id, kind = .room, parent = parent, x = x, y = y, w = 20, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect}}
}

parented_note :: proc(id: string, parent: string, x: f64, y: f64) -> Object {
	note := test_note(id, x, y)
	note.parent = parent

	return note
}

@(test)
a_frame_holds_rooms_and_objects :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	_, rejection := submit_op(&chambers, chamber, client, add_op("op-1", test_frame("keep")))
	testing.expect_value(t, rejection, Op_Rejection.none)

	_, rejection = submit_op(&chambers, chamber, client, add_op("op-2", framed_room("hall", "keep")))
	testing.expect_value(t, rejection, Op_Rejection.none)

	_, rejection = submit_op(&chambers, chamber, client, add_op("op-3", parented_note("n", "keep", 1, 1)))
	testing.expect_value(t, rejection, Op_Rejection.none)

	_, rejection = submit_op(&chambers, chamber, client, add_op("op-4", parented_note("m", "hall", 1, 1)))
	testing.expect_value(t, rejection, Op_Rejection.none)
}

@(test)
a_frame_takes_no_parent :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_frame("outer")))
	submit_op(&chambers, chamber, client, add_op("op-2", framed_room("hall")))

	parents := [?]string{"outer", "hall", "nowhere"}
	op_ids := [?]string{"op-3", "op-4", "op-5"}
	for parent, index in parents {
		inner := test_frame("inner")
		inner.parent = parent
		_, rejection := submit_op(&chambers, chamber, client, add_op(op_ids[index], inner))
		testing.expectf(t, rejection == .invalid_parent, "a frame parented to %q was answered %v", parent, rejection)
	}

	submit_op(&chambers, chamber, client, add_op("op-6", test_frame("inner")))
	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "op-7", type = .update, id = "inner", kind = .frame, patch = Object_Patch{parent = "outer", x = 0.0, y = 0.0}})
	testing.expect_value(t, rejection, Op_Rejection.invalid_parent)
	testing.expect_value(t, chamber.objects["inner"].parent, "")
}

@(test)
a_room_stands_in_a_frame_but_not_in_a_room :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", framed_room("hall")))
	submit_op(&chambers, chamber, client, add_op("op-2", test_note("scrap")))

	_, rejection := submit_op(&chambers, chamber, client, add_op("op-3", framed_room("hut", "hall")))
	testing.expect_value(t, rejection, Op_Rejection.invalid_parent)

	_, rejection = submit_op(&chambers, chamber, client, add_op("op-4", framed_room("hut", "scrap")))
	testing.expect_value(t, rejection, Op_Rejection.parent_not_container)

	_, rejection = submit_op(&chambers, chamber, client, add_op("op-5", framed_room("hut", "nowhere")))
	testing.expect_value(t, rejection, Op_Rejection.parent_not_container)
}

@(test)
a_deleted_frame_takes_no_child :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_frame("keep")))
	submit_op(&chambers, chamber, client, Op{op_id = "op-2", type = .delete, id = "keep"})

	_, rejection := submit_op(&chambers, chamber, client, add_op("op-3", parented_note("n", "keep", 1, 1)))
	testing.expect_value(t, rejection, Op_Rejection.parent_not_container)
}

@(test)
a_frame_never_rotates_and_takes_a_valid_color :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	tilted := test_frame("tilted")
	tilted.rot = 10
	_, rejection := submit_op(&chambers, chamber, client, add_op("op-1", tilted))
	testing.expect_value(t, rejection, Op_Rejection.rotation_not_allowed)

	tinted := test_frame("tinted")
	tinted.props = Frame_Props{weight = .fine, dash = .solid, color = "red"}
	_, rejection = submit_op(&chambers, chamber, client, add_op("op-2", tinted))
	testing.expect_value(t, rejection, Op_Rejection.invalid_payload)
}

@(test)
a_line_end_cannot_attach_to_a_frame :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_frame("keep")))

	_, rejection := submit_op(&chambers, chamber, client, add_op("op-2", test_line("rope", 0, 0, Free_End{0, 0}, Attached_End{"keep"})))
	testing.expect_value(t, rejection, Op_Rejection.invalid_attachment)
}

@(test)
deleting_a_frame_releases_its_children_where_they_stand :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_frame("keep", 100, 50)))
	submit_op(&chambers, chamber, client, add_op("op-2", framed_room("hall", "keep", 10, 5)))
	submit_op(&chambers, chamber, client, add_op("op-3", parented_note("n", "hall", 3, 4)))
	submit_op(&chambers, chamber, client, add_op("op-4", parented_note("m", "keep", 7, 8)))
	submit_op(&chambers, chamber, client, add_op("op-5", parented_note("a", "keep", 1, 2)))

	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "op-6", type = .delete, id = "keep"})
	testing.expect_value(t, rejection, Op_Rejection.none)

	testing.expect(t, "keep" not_in chamber.objects)
	expect_placed(t, chamber.objects["hall"], "", 110, 55)
	expect_placed(t, chamber.objects["m"], "", 107, 58)
	expect_placed(t, chamber.objects["a"], "", 101, 52)
	expect_placed(t, chamber.objects["n"], "hall", 3, 4)

	applied := double.appended[len(double.appended) - 1]
	testing.expect_value(t, len(applied.op.deleted), 0)
	testing.expect_value(t, len(applied.effects), 3)
	if len(applied.effects) != 3 {
		return
	}

	testing.expect_value(t, applied.effects[0].id, "a")
	testing.expect_value(t, applied.effects[1].id, "hall")
	testing.expect_value(t, applied.effects[2].id, "m")

	release := applied.effects[1].change.(Object_Patch)
	testing.expect_value(t, release.parent.?, "")
	testing.expect_value(t, release.x.?, 110)
	testing.expect_value(t, release.y.?, 55)
	testing.expect(t, release.props == nil)
}

@(test)
a_frame_deleted_in_a_batch_carries_its_releases_on_its_delete :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_frame("keep", 100, 100)))
	submit_op(&chambers, chamber, client, add_op("op-2", parented_note("scrap", "keep", 10, 20)))
	submit_op(&chambers, chamber, client, add_op("op-3", parented_note("chest", "keep", 40, 20)))

	batch := Op {
		op_id = "op-4",
		type = .batch,
		ops = []Op{{type = .delete, id = "scrap"}, {type = .delete, id = "keep"}},
	}
	_, rejection := submit_op(&chambers, chamber, client, batch)
	testing.expect_value(t, rejection, Op_Rejection.none)

	expect_placed(t, chamber.objects["chest"], "", 140, 120)
	testing.expect(t, "scrap" not_in chamber.objects)

	applied := double.appended[len(double.appended) - 1]
	testing.expect_value(t, len(applied.effects), 0)
	testing.expect_value(t, len(applied.op.ops), 2)
	testing.expect_value(t, len(applied.op.ops[0].effects), 0)
	testing.expect_value(t, len(applied.op.ops[1].effects), 1)
	if len(applied.op.ops[1].effects) == 1 {
		testing.expect_value(t, applied.op.ops[1].effects[0].id, "chest")
	}
}

@(test)
a_rejected_batch_puts_a_frames_children_back :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_frame("keep", 100, 100)))
	submit_op(&chambers, chamber, client, add_op("op-2", parented_note("scrap", "keep", 10, 20)))

	batch := Op {
		op_id = "op-3",
		type = .batch,
		ops = []Op{{type = .delete, id = "keep"}, {type = .add, object = parented_note("stray", "nowhere", 0, 0)}},
	}
	_, rejection := submit_op(&chambers, chamber, client, batch)
	testing.expect_value(t, rejection, Op_Rejection.parent_not_container)

	testing.expect(t, "keep" in chamber.objects)
	expect_placed(t, chamber.objects["scrap"], "keep", 10, 20)
}

@(test)
a_line_end_freed_in_a_framed_room_lands_at_its_world_center :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_frame("keep", 100, 50)))
	submit_op(&chambers, chamber, client, add_op("op-2", framed_room("hall", "keep", 10, 5)))
	submit_op(&chambers, chamber, client, add_op("op-3", parented_note("n", "hall", 0, 0)))
	submit_op(&chambers, chamber, client, add_op("op-4", test_line("rope", 0, 0, Free_End{0, 0}, Attached_End{"n"})))

	submit_op(&chambers, chamber, client, Op{op_id = "op-5", type = .delete, id = "n"})

	freed := chamber.objects["rope"].props.(Line_Props).points[1].(Free_End)
	testing.expect_value(t, freed, Free_End{110 + 15, 55 + 20})
}

@(private = "file")
expect_placed :: proc(t: ^testing.T, object: Object, parent: string, x, y: f64, loc := #caller_location) {
	testing.expect_value(t, object.parent, parent, loc = loc)
	testing.expect_value(t, [2]f64{object.x, object.y}, [2]f64{x, y}, loc = loc)
}
