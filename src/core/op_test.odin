package core

import "core:testing"

test_note :: proc(id: string, x: f64 = 1, y: f64 = 2) -> Object {
	return Object{id = id, kind = .note, x = x, y = y, w = 30, h = 40, props = Note_Props{"text", "red", 12}}
}

add_op :: proc(object: Object, assign_z := true) -> Op {
	return Op{op_id = "op", type = .add, object = object, assign_z = assign_z}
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

	first, _ := submit_op(&chambers, chamber, client, add_op(test_note("a")))
	second, rejection := submit_op(&chambers, chamber, client, add_op(test_note("b")))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, first.?, i64(1))
	testing.expect_value(t, second.?, i64(2))
	testing.expect_value(t, chamber.objects["a"].z, 1)
	testing.expect_value(t, chamber.objects["b"].z, 2)
	testing.expect_value(t, double.appended[1].op.object.?.z, 2)
	testing.expect_value(t, double.changes[1].upserted[0].id, "b")
}

@(test)
an_add_keeps_a_supplied_z :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	note := test_note("a")
	note.z = 7
	submit_op(&chambers, chamber, client, add_op(note, assign_z = false))

	testing.expect_value(t, chamber.objects["a"].z, 7)
}

@(test)
a_live_id_cannot_be_added_twice_but_a_deleted_one_can :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op(test_note("a")))
	duplicate, rejection := submit_op(&chambers, chamber, client, add_op(test_note("a")))

	testing.expect_value(t, rejection, Op_Rejection.duplicate_id)
	testing.expect(t, duplicate == nil)

	submit_op(&chambers, chamber, client, Op{op_id = "op", type = .delete, id = "a"})
	_, rejection = submit_op(&chambers, chamber, client, add_op(test_note("a")))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.seq, i64(3))
}

@(test)
an_update_replaces_only_listed_fields :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op(test_note("a")))
	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "op", type = .update, id = "a", patch = Object_Patch{x = 9}})

	updated := chamber.objects["a"]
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

	submit_op(&chambers, chamber, client, add_op(test_note("a")))
	submit_op(&chambers, chamber, client, Op{op_id = "op", type = .update, id = "a", patch = Object_Patch{props = Note_Props{"new", "blue", 14}}})

	testing.expect_value(t, chamber.objects["a"].props.(Note_Props), Note_Props{"new", "blue", 14})
}

@(test)
props_of_another_kind_are_invalid :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op(test_note("a")))
	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "op", type = .update, id = "a", patch = Object_Patch{props = Shape_Props{.rect, "blue"}}})

	testing.expect_value(t, rejection, Op_Rejection.invalid_payload)
	testing.expect_value(t, chamber.seq, i64(1))
}

@(test)
a_patch_naming_an_immutable_field_is_rejected :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op(test_note("a")))

	for field in Immutable_Field {
		_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "op", type = .update, id = "a", patch = Object_Patch{named_immutable = {field}}})
		testing.expect_value(t, rejection, Op_Rejection.immutable_field)
	}
}

@(test)
an_update_or_delete_of_an_unknown_id_is_a_no_op :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	updated, update_rejection := submit_op(&chambers, chamber, client, Op{op_id = "op", type = .update, id = "nowhere", patch = Object_Patch{x = 1}})
	deleted, delete_rejection := submit_op(&chambers, chamber, client, Op{op_id = "op", type = .delete, id = "nowhere"})

	testing.expect(t, updated == nil && deleted == nil)
	testing.expect_value(t, update_rejection, Op_Rejection.none)
	testing.expect_value(t, delete_rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.seq, i64(0))
	testing.expect_value(t, len(double.appended), 0)
}

@(test)
sizes_must_be_positive_except_on_corridors :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	for size in ([][2]f64{{0, 10}, {10, 0}, {-1, 10}}) {
		note := test_note("a")
		note.w, note.h = size[0], size[1]
		_, rejection := submit_op(&chambers, chamber, client, add_op(note))
		testing.expect_value(t, rejection, Op_Rejection.invalid_size)
	}

	corridor := Object{id = "c", kind = .corridor, w = 1, props = Corridor_Props{width = 10}}
	_, rejection := submit_op(&chambers, chamber, client, add_op(corridor))
	testing.expect_value(t, rejection, Op_Rejection.invalid_size)

	submit_op(&chambers, chamber, client, add_op(test_note("a")))
	_, rejection = submit_op(&chambers, chamber, client, Op{op_id = "op", type = .update, id = "a", patch = Object_Patch{h = 0}})
	testing.expect_value(t, rejection, Op_Rejection.invalid_size)
	testing.expect_value(t, chamber.objects["a"].h, 40)
}

@(test)
clear_removes_every_object :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op(test_note("a")))
	submit_op(&chambers, chamber, client, add_op(test_note("b")))
	seq, rejection := submit_op(&chambers, chamber, client, Op{op_id = "op", type = .clear})

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(3))
	testing.expect_value(t, len(chamber.objects), 0)
	testing.expect(t, double.changes[2].cleared)
}
