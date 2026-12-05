package core

import "base:runtime"
import "core:testing"

// Rebuilds the indexes from the chamber's objects and compares them with the ones it kept.
expect_indexes_follow_objects :: proc(t: ^testing.T, chamber: ^Chamber, loc := #caller_location) {
	children := make(map[string]Id_Set, context.temp_allocator)
	attached_lines := make(map[string]Id_Set, context.temp_allocator)

	for id, object in chamber.objects {
		if object.parent != "" {
			index_into(&children, object.parent, id)
		}

		if line, is_line := object.props.(Line_Props); is_line {
			for end in line.points {
				if attached, is_attached := end.(Attached_End); is_attached {
					index_into(&attached_lines, attached.object, id)
				}
			}
		}
	}

	expect_same_index(t, "children", chamber.children, children, loc)
	expect_same_index(t, "attached lines", chamber.attached_lines, attached_lines, loc)
}

@(private = "file")
index_into :: proc(index: ^map[string]Id_Set, target: string, id: string) {
	if target not_in index^ {
		index[target] = make(Id_Set, context.temp_allocator)
	}

	linked := &index[target]
	linked^[id] = {}
}

@(private = "file")
expect_same_index :: proc(t: ^testing.T, name: string, kept: map[string]Id_Set, rebuilt: map[string]Id_Set, loc: runtime.Source_Code_Location) {
	testing.expectf(t, len(kept) == len(rebuilt), "%s index has %d entries, the objects give %d", name, len(kept), len(rebuilt), loc = loc)

	for target, ids in rebuilt {
		held, found := kept[target]
		testing.expectf(t, found && len(held) == len(ids), "%s of %q: kept %v, the objects give %v", name, target, held, ids, loc = loc)

		for id in ids {
			testing.expectf(t, id in held, "%s of %q lacks %q", name, target, id, loc = loc)
		}
	}
}

@(private = "file")
test_room_at :: proc(id: string, parent: string, x, y: f64) -> Object {
	room := test_room(id, x, y)
	room.parent = parent

	return room
}

@(test)
the_indexes_follow_adds_reparents_reattachments_deletes_and_rollbacks :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	for object in ([]Object {
		test_frame("keep", 0, 0),
		test_room_at("hall", "keep", 10, 10),
		test_room("den", 300, 300),
		parented_note("n", "hall", 1, 1),
		parented_note("o", "hall", 5, 5),
		parented_note("p", "keep", 50, 50),
		test_note("m", 200, 0),
		test_line("rope", 0, 0, Attached_End{"hall"}, Attached_End{"n"}),
		test_line("loop", 0, 0, Attached_End{"m"}, Attached_End{"m"}),
		test_line("cord", 0, 0, Attached_End{"o"}, Free_End{1, 1}),
	}) {
		_, rejection := submit_op(&chambers, chamber, client, add_op(object.id, object))
		testing.expect_value(t, rejection, Op_Rejection.none)
	}
	expect_indexes_follow_objects(t, chamber)

	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "reparent", type = .update, id = "n", kind = .note, patch = Object_Patch{parent = "den", x = 2, y = 2}})
	testing.expect_value(t, rejection, Op_Rejection.none)
	expect_indexes_follow_objects(t, chamber)

	reattached := chamber.objects["rope"].props.(Line_Props)
	reattached.points = []Line_End{Attached_End{"m"}, Attached_End{"n"}}
	_, rejection = submit_op(&chambers, chamber, client, Op{op_id = "reattach", type = .update, id = "rope", kind = .line, patch = Object_Patch{props = reattached}})
	testing.expect_value(t, rejection, Op_Rejection.none)
	expect_indexes_follow_objects(t, chamber)

	rejected := batch_op("rejected", Op{type = .delete, id = "den"}, Op{type = .delete, id = "m"}, Op{type = .delete, id = "keep"}, add_op("", parented_note("stray", "nowhere", 0, 0)))
	_, rejection = submit_op(&chambers, chamber, client, rejected)
	testing.expect_value(t, rejection, Op_Rejection.parent_not_container)
	testing.expect_value(t, len(chamber.objects), 10)
	expect_indexes_follow_objects(t, chamber)

	_, rejection = submit_op(&chambers, chamber, client, Op{op_id = "delete-hall", type = .delete, id = "hall"})
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect(t, "o" not_in chamber.objects)
	expect_indexes_follow_objects(t, chamber)

	_, rejection = submit_op(&chambers, chamber, client, batch_op("delete-rest", Op{type = .delete, id = "m"}, Op{type = .delete, id = "keep"}, Op{type = .delete, id = "den"}))
	testing.expect_value(t, rejection, Op_Rejection.none)
	expect_indexes_follow_objects(t, chamber)
	testing.expect_value(t, len(chamber.children), 0)
	testing.expect_value(t, len(chamber.attached_lines), 0)
}

@(test)
a_loaded_chamber_indexes_its_stored_objects :: proc(t: ^testing.T) {
	double: Storage_Double
	double.projected = []Object {
		test_room("hall", 0, 0),
		parented_note("n", "hall", 1, 1),
		test_line("rope", 0, 0, Attached_End{"n"}, Attached_End{"hall"}),
	}
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	testing.expect_value(t, len(chamber.objects), 3)
	expect_indexes_follow_objects(t, chamber)

	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "delete-hall", type = .delete, id = "hall"})
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, len(chamber.objects), 1)
	expect_indexes_follow_objects(t, chamber)
}

@(test)
a_room_delete_frees_each_attached_line_once_in_id_order :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	a := parented_note("a", "hall", 5, 6)
	a.w, a.h = 10, 10
	b := parented_note("b", "hall", 20, 6)
	b.w, b.h = 10, 10
	inner := test_line("l3", 2, 2, Attached_End{"a"}, Free_End{0, 0})
	inner.parent = "hall"

	for object in ([]Object {
		test_room("hall", 100, 100),
		test_room("den", 300, 300),
		a,
		b,
		inner,
		test_line("l2", 10, 10, Attached_End{"a"}, Attached_End{"b"}),
		test_line("l1", 0, 0, Attached_End{"hall"}, Free_End{1, 1}),
		test_line("l0", 0, 0, Attached_End{"den"}, Free_End{1, 1}),
	}) {
		submit_op(&chambers, chamber, client, add_op(object.id, object))
	}

	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "delete-hall", type = .delete, id = "hall"})
	testing.expect_value(t, rejection, Op_Rejection.none)

	applied := double.appended[len(double.appended) - 1]
	testing.expect_value(t, len(applied.op.deleted), 3)
	if len(applied.op.deleted) == 3 {
		testing.expect_value(t, applied.op.deleted[0], "a")
		testing.expect_value(t, applied.op.deleted[1], "b")
		testing.expect_value(t, applied.op.deleted[2], "l3")
	}

	testing.expect_value(t, len(applied.effects), 2)
	if len(applied.effects) == 2 {
		testing.expect_value(t, applied.effects[0].id, "l1")
		testing.expect_value(t, applied.effects[1].id, "l2")
	}

	l1 := chamber.objects["l1"].props.(Line_Props).points
	testing.expect_value(t, l1[0].(Free_End), Free_End{120, 110})
	testing.expect_value(t, l1[1].(Free_End), Free_End{1, 1})

	l2 := chamber.objects["l2"].props.(Line_Props).points
	testing.expect_value(t, l2[0].(Free_End), Free_End{100, 101})
	testing.expect_value(t, l2[1].(Free_End), Free_End{115, 101})

	testing.expect_value(t, chamber.objects["l0"].props.(Line_Props).points[0].(Attached_End).object, "den")
	expect_indexes_follow_objects(t, chamber)
}

@(test)
each_delete_in_a_batch_frees_the_line_ends_its_object_held :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	for object in ([]Object{test_note("a", 1, 2), test_note("b", 100, 2), test_line("rope", 0, 0, Attached_End{"a"}, Attached_End{"b"})}) {
		submit_op(&chambers, chamber, client, add_op(object.id, object))
	}

	_, rejection := submit_op(&chambers, chamber, client, batch_op("delete-both", Op{type = .delete, id = "a"}, Op{type = .delete, id = "b"}))
	testing.expect_value(t, rejection, Op_Rejection.none)

	ops := double.appended[len(double.appended) - 1].op.ops
	testing.expect_value(t, len(ops), 2)
	if len(ops) == 2 && len(ops[0].effects) == 1 && len(ops[1].effects) == 1 {
		first := ops[0].effects[0].patch.props.(Line_Props).points
		testing.expect_value(t, first[0].(Free_End), Free_End{16, 22})
		testing.expect_value(t, first[1].(Attached_End).object, "b")

		second := ops[1].effects[0].patch.props.(Line_Props).points
		testing.expect_value(t, second[0].(Free_End), Free_End{16, 22})
		testing.expect_value(t, second[1].(Free_End), Free_End{115, 22})
	} else {
		testing.fail_now(t, "each delete should carry one effect")
	}

	expect_indexes_follow_objects(t, chamber)
	testing.expect_value(t, len(chamber.attached_lines), 0)
}
