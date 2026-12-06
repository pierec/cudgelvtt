package core

import "base:runtime"
import "core:container/rbtree"
import "core:fmt"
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

	expect_z_counts_follow_objects(t, chamber, loc)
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
		test_frame(uid("keep"), 0, 0),
		test_room_at(uid("hall"), uid("keep"), 10, 10),
		test_room(uid("den"), 300, 300),
		parented_note(uid("n"), uid("hall"), 1, 1),
		parented_note(uid("o"), uid("hall"), 5, 5),
		parented_note(uid("p"), uid("keep"), 50, 50),
		test_note(uid("m"), 200, 0),
		test_line(uid("rope"), 0, 0, Attached_End{uid("hall")}, Attached_End{uid("n")}),
		test_line(uid("loop"), 0, 0, Attached_End{uid("m")}, Attached_End{uid("m")}),
		test_line(uid("cord"), 0, 0, Attached_End{uid("o")}, Free_End{1, 1}),
	}) {
		_, rejection := submit_op(&chambers, chamber, client, add_op(object.id, object))
		testing.expect_value(t, rejection, Op_Rejection.none)
	}
	expect_indexes_follow_objects(t, chamber)

	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "reparent", type = .update, id = uid("n"), kind = .note, patch = Object_Patch{parent = uid("den"), x = 2, y = 2}})
	testing.expect_value(t, rejection, Op_Rejection.none)
	expect_indexes_follow_objects(t, chamber)

	reattached := chamber.objects[uid("rope")].props.(Line_Props)
	reattached.points = []Line_End{Attached_End{uid("m")}, Attached_End{uid("n")}}
	_, rejection = submit_op(&chambers, chamber, client, Op{op_id = "reattach", type = .update, id = uid("rope"), kind = .line, patch = Object_Patch{props = reattached}})
	testing.expect_value(t, rejection, Op_Rejection.none)
	expect_indexes_follow_objects(t, chamber)

	rejected := batch_op("rejected", Op{type = .delete, id = uid("den")}, Op{type = .delete, id = uid("m")}, Op{type = .delete, id = uid("keep")}, add_op("", parented_note(uid("stray"), "nowhere", 0, 0)))
	_, rejection = submit_op(&chambers, chamber, client, rejected)
	testing.expect_value(t, rejection, Op_Rejection.parent_not_container)
	testing.expect_value(t, len(chamber.objects), 10)
	expect_indexes_follow_objects(t, chamber)

	_, rejection = submit_op(&chambers, chamber, client, Op{op_id = "delete-hall", type = .delete, id = uid("hall")})
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect(t, uid("o") not_in chamber.objects)
	expect_indexes_follow_objects(t, chamber)

	_, rejection = submit_op(&chambers, chamber, client, batch_op("delete-rest", Op{type = .delete, id = uid("m")}, Op{type = .delete, id = uid("keep")}, Op{type = .delete, id = uid("den")}))
	testing.expect_value(t, rejection, Op_Rejection.none)
	expect_indexes_follow_objects(t, chamber)
	testing.expect_value(t, len(chamber.children), 0)
	testing.expect_value(t, len(chamber.attached_lines), 0)
}

@(test)
a_loaded_chamber_indexes_its_stored_objects :: proc(t: ^testing.T) {
	double: Storage_Double
	double.projected = []Object {
		test_room(uid("hall"), 0, 0),
		parented_note(uid("n"), uid("hall"), 1, 1),
		test_line(uid("rope"), 0, 0, Attached_End{uid("n")}, Attached_End{uid("hall")}),
	}
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	testing.expect_value(t, len(chamber.objects), 3)
	expect_indexes_follow_objects(t, chamber)

	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "delete-hall", type = .delete, id = uid("hall")})
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, len(chamber.objects), 1)
	expect_indexes_follow_objects(t, chamber)
}

@(test)
a_room_delete_frees_each_attached_line_once_in_id_order :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	a := parented_note(uid("a"), uid("hall"), 5, 6)
	a.w, a.h = 10, 10
	b := parented_note(uid("b"), uid("hall"), 20, 6)
	b.w, b.h = 10, 10
	inner := test_line(uid("l3"), 2, 2, Attached_End{uid("a")}, Free_End{0, 0})
	inner.parent = uid("hall")

	for object in ([]Object {
		test_room(uid("hall"), 100, 100),
		test_room(uid("den"), 300, 300),
		a,
		b,
		inner,
		test_line(uid("l2"), 10, 10, Attached_End{uid("a")}, Attached_End{uid("b")}),
		test_line(uid("l1"), 0, 0, Attached_End{uid("hall")}, Free_End{1, 1}),
		test_line(uid("l0"), 0, 0, Attached_End{uid("den")}, Free_End{1, 1}),
	}) {
		submit_op(&chambers, chamber, client, add_op(object.id, object))
	}

	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "delete-hall", type = .delete, id = uid("hall")})
	testing.expect_value(t, rejection, Op_Rejection.none)

	applied := double.appended[len(double.appended) - 1]
	testing.expect_value(t, len(applied.op.deleted), 3)
	if len(applied.op.deleted) == 3 {
		testing.expect_value(t, applied.op.deleted[0], uid("a"))
		testing.expect_value(t, applied.op.deleted[1], uid("b"))
		testing.expect_value(t, applied.op.deleted[2], uid("l3"))
	}

	testing.expect_value(t, len(applied.effects), 2)
	if len(applied.effects) == 2 {
		testing.expect_value(t, applied.effects[0].id, uid("l1"))
		testing.expect_value(t, applied.effects[1].id, uid("l2"))
	}

	l1 := chamber.objects[uid("l1")].props.(Line_Props).points
	testing.expect_value(t, l1[0].(Free_End), Free_End{120, 110})
	testing.expect_value(t, l1[1].(Free_End), Free_End{1, 1})

	l2 := chamber.objects[uid("l2")].props.(Line_Props).points
	testing.expect_value(t, l2[0].(Free_End), Free_End{100, 101})
	testing.expect_value(t, l2[1].(Free_End), Free_End{115, 101})

	testing.expect_value(t, chamber.objects[uid("l0")].props.(Line_Props).points[0].(Attached_End).object, uid("den"))
	expect_indexes_follow_objects(t, chamber)
}

@(test)
each_delete_in_a_batch_frees_the_line_ends_its_object_held :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	for object in ([]Object{test_note(uid("a"), 1, 2), test_note(uid("b"), 100, 2), test_line(uid("rope"), 0, 0, Attached_End{uid("a")}, Attached_End{uid("b")})}) {
		submit_op(&chambers, chamber, client, add_op(object.id, object))
	}

	_, rejection := submit_op(&chambers, chamber, client, batch_op("delete-both", Op{type = .delete, id = uid("a")}, Op{type = .delete, id = uid("b")}))
	testing.expect_value(t, rejection, Op_Rejection.none)

	ops := double.appended[len(double.appended) - 1].op.ops
	testing.expect_value(t, len(ops), 2)
	if len(ops) == 2 && len(ops[0].effects) == 1 && len(ops[1].effects) == 1 {
		first := ops[0].effects[0].change.(Line_Conversion).points
		testing.expect_value(t, first[0].(Free_End), Free_End{16, 22})
		testing.expect_value(t, first[1].(Attached_End).object, uid("b"))

		second := ops[1].effects[0].change.(Line_Conversion).points
		testing.expect_value(t, second[0].(Free_End), Free_End{16, 22})
		testing.expect_value(t, second[1].(Free_End), Free_End{115, 22})
	} else {
		testing.fail_now(t, "each delete should carry one effect")
	}

	expect_indexes_follow_objects(t, chamber)
	testing.expect_value(t, len(chamber.attached_lines), 0)
}

// The z index holds the count of live objects at each z and nothing else.
expect_z_counts_follow_objects :: proc(t: ^testing.T, chamber: ^Chamber, loc := #caller_location) {
	counts := make(map[int]int, context.temp_allocator)
	for _, object in chamber.objects {
		counts[object.z] += 1
	}

	testing.expectf(t, rbtree.len(chamber.z_counts) == len(counts), "z index has %d entries, the objects give %d", rbtree.len(chamber.z_counts), len(counts), loc = loc)

	for z, count in counts {
		kept, found := rbtree.find_value(chamber.z_counts, z)
		testing.expectf(t, found && kept == count, "z %d: kept %d, the objects give %d", z, kept, count, loc = loc)
	}

	highest := min(int)
	for _, object in chamber.objects {
		highest = max(highest, object.z)
	}

	top := rbtree.last(&chamber.z_counts)
	testing.expect_value(t, top.key if top != nil else min(int), highest if len(chamber.objects) > 0 else min(int))
}

@(private = "file")
z_note :: proc(name: string, z: int) -> Object {
	note := test_note(uid(name))
	note.z = z

	return note
}

@(private = "file")
add_at_z :: proc(t: ^testing.T, chambers: ^Chambers, chamber: ^Chamber, client: Client, name: string, z: int) {
	_, rejection := submit_op(chambers, chamber, client, add_op(name, z_note(name, z), assign_z = false))
	testing.expect_value(t, rejection, Op_Rejection.none)
}

@(private = "file")
set_z :: proc(t: ^testing.T, chambers: ^Chambers, chamber: ^Chamber, client: Client, op_id: string, name: string, z: int) {
	_, rejection := submit_op(chambers, chamber, client, Op{op_id = op_id, type = .update, id = uid(name), kind = .note, patch = Object_Patch{z = z}})
	testing.expect_value(t, rejection, Op_Rejection.none)
}

@(test)
the_next_z_is_one_in_an_empty_chamber_and_above_the_highest_otherwise :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	testing.expect_value(t, next_z(chamber), 1)

	add_at_z(t, &chambers, chamber, client, "low", -5)
	testing.expect_value(t, next_z(chamber), -4)

	add_at_z(t, &chambers, chamber, client, "high", 40)
	add_at_z(t, &chambers, chamber, client, "twin", 40)
	testing.expect_value(t, next_z(chamber), 41)
	expect_indexes_follow_objects(t, chamber)
}

@(test)
the_next_z_falls_when_the_top_object_is_deleted_or_lowered :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	add_at_z(t, &chambers, chamber, client, "a", 3)
	add_at_z(t, &chambers, chamber, client, "b", 8)
	add_at_z(t, &chambers, chamber, client, "c", 8)

	submit_op(&chambers, chamber, client, delete_op("delete-b", uid("b")))
	testing.expect_value(t, next_z(chamber), 9)

	submit_op(&chambers, chamber, client, delete_op("delete-c", uid("c")))
	testing.expect_value(t, next_z(chamber), 4)

	set_z(t, &chambers, chamber, client, "lower", "a", -2)
	testing.expect_value(t, next_z(chamber), -1)
	expect_indexes_follow_objects(t, chamber)

	submit_op(&chambers, chamber, client, delete_op("delete-a", uid("a")))
	testing.expect_value(t, next_z(chamber), 1)
	testing.expect_value(t, rbtree.len(chamber.z_counts), 0)
}

@(test)
deleting_a_room_releases_the_z_of_its_children :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	add_at_z(t, &chambers, chamber, client, "base", 2)
	room := test_room(uid("hall"), 0, 0)
	room.w, room.h = 100, 100
	room.z = 3
	submit_op(&chambers, chamber, client, add_op("hall", room, assign_z = false))
	child := parented_note(uid("kid"), uid("hall"), 5, 5)
	child.z = 50
	_, rejection := submit_op(&chambers, chamber, client, add_op("kid", child, assign_z = false))
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, next_z(chamber), 51)

	submit_op(&chambers, chamber, client, delete_op("delete-hall", uid("hall")))

	testing.expect_value(t, len(chamber.objects), 1)
	testing.expect_value(t, next_z(chamber), 3)
	expect_indexes_follow_objects(t, chamber)
}

@(test)
a_refused_batch_leaves_the_z_index_as_it_was :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	add_at_z(t, &chambers, chamber, client, "a", 4)

	refused := batch_op("refused", add_op("", z_note("high", 90), assign_z = false), Op{type = .delete, id = uid("a")}, add_op("", parented_note(uid("stray"), "nowhere", 0, 0)))
	_, rejection := submit_op(&chambers, chamber, client, refused)

	testing.expect_value(t, rejection, Op_Rejection.parent_not_container)
	testing.expect_value(t, next_z(chamber), 5)
	expect_indexes_follow_objects(t, chamber)
}

@(test)
a_revert_puts_back_the_z_it_restores :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	add_at_z(t, &chambers, chamber, client, "a", 6)
	set_z(t, &chambers, chamber, client, "raise", "a", 70)
	testing.expect_value(t, next_z(chamber), 71)

	seq, _ := submit_op(&chambers, chamber, client, Op{op_id = "revert-1", type = .revert, reverted_seq = 2})
	testing.expect(t, seq != nil)
	testing.expect_value(t, next_z(chamber), 7)
	expect_indexes_follow_objects(t, chamber)

	submit_op(&chambers, chamber, client, delete_op("delete-a", uid("a")))
	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "revert-2", type = .revert, reverted_seq = 4})
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, next_z(chamber), 7)
	expect_indexes_follow_objects(t, chamber)
}

@(test)
a_loaded_chamber_counts_the_z_of_its_stored_objects :: proc(t: ^testing.T) {
	double: Storage_Double
	double.projected = []Object{z_note("a", 12), z_note("b", 12), z_note("c", -3)}
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	testing.expect_value(t, next_z(chamber), 13)
	expect_indexes_follow_objects(t, chamber)

	submit_op(&chambers, chamber, client, delete_op("delete-a", uid("a")))
	testing.expect_value(t, next_z(chamber), 13)

	submit_op(&chambers, chamber, client, delete_op("delete-b", uid("b")))
	testing.expect_value(t, next_z(chamber), -2)
}

@(test)
the_next_z_stops_at_the_limit_whatever_is_stored :: proc(t: ^testing.T) {
	double: Storage_Double
	double.projected = []Object{z_note("a", Z_LIMIT - 1)}
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	testing.expect_value(t, next_z(chamber), Z_LIMIT)

	add_at_z(t, &chambers, chamber, client, "edge", Z_LIMIT)
	testing.expect_value(t, next_z(chamber), Z_LIMIT)

	add_at_z(t, &chambers, chamber, client, "beyond", Z_LIMIT + 1)
	testing.expect_value(t, next_z(chamber), Z_LIMIT)

	add_at_z(t, &chambers, chamber, client, "largest", max(int))
	testing.expect_value(t, next_z(chamber), Z_LIMIT)
	expect_indexes_follow_objects(t, chamber)
}

@(test)
the_next_z_rises_to_the_lower_limit_when_everything_is_below_it :: proc(t: ^testing.T) {
	double: Storage_Double
	double.projected = []Object{z_note("a", min(int)), z_note("b", -Z_LIMIT - 5)}
	chambers := test_chambers(&double, 10)
	chamber, _ := op_chamber(t, &double, &chambers)

	testing.expect_value(t, next_z(chamber), -Z_LIMIT)
}

@(test)
the_z_index_equals_a_scan_after_a_mix_of_ops :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.objects_per_chamber = 200
	chamber, client := op_chamber(t, &double, &chambers)

	seed := u64(7)
	next_random :: proc(seed: ^u64, below: int) -> int {
		seed^ = seed^ * 6364136223846793005 + 1442695040888963407

		return int((seed^ >> 33) % u64(below))
	}

	live := make([dynamic]string, context.temp_allocator)
	for step in 0 ..< 400 {
		op_id := fmt.tprintf("mix-%d", step)
		switch next_random(&seed, 4) {
		case 0:
			name := fmt.tprintf("n%d", step)
			note := z_note(name, next_random(&seed, 20) - 10)
			_, rejection := submit_op(&chambers, chamber, client, add_op(op_id, note, assign_z = next_random(&seed, 2) == 0))
			if rejection == .none {
				append(&live, uid(name))
			}

		case 1:
			if len(live) > 0 {
				id := live[next_random(&seed, len(live))]
				submit_op(&chambers, chamber, client, Op{op_id = op_id, type = .update, id = id, kind = .note, patch = Object_Patch{z = next_random(&seed, 20) - 10}})
			}

		case 2:
			if len(live) > 0 {
				at := next_random(&seed, len(live))
				submit_op(&chambers, chamber, client, delete_op(op_id, live[at]))
				unordered_remove(&live, at)
			}

		case 3:
			refused := batch_op(op_id, add_op("", z_note(fmt.tprintf("r%d", step), 500), assign_z = false), add_op("", parented_note(uid("stray"), "nowhere", 0, 0)))
			submit_op(&chambers, chamber, client, refused)
		}

		expect_z_counts_follow_objects(t, chamber)
	}

	testing.expect(t, len(chamber.objects) > 0)
}
