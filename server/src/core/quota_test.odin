package core

import "core:strings"
import "core:testing"

written_note :: proc(id: string, length: int, x: f64 = 1, y: f64 = 2) -> Object {
	note := test_note(id, x, y)
	note.props = Note_Props{text = strings.repeat("x", length, context.temp_allocator), color = "#ff0000", size = 12, wrap = true}

	return note
}

text_op :: proc(op_id: string, id: string, length: int) -> Op {
	props := Note_Props{text = strings.repeat("y", length, context.temp_allocator), color = "#ff0000", size = 12, wrap = true}

	return Op{op_id = op_id, type = .update, id = id, kind = .note, patch = Object_Patch{props = props}}
}

@(test)
an_object_counts_its_strings_and_arrays_plus_an_allowance :: proc(t: ^testing.T) {
	testing.expect_value(t, object_bytes(written_note("abc", 1000)), OBJECT_ALLOWANCE_BYTES + 3 + 1000 + 7)

	line := test_line(uid("rope"), 0, 0, Attached_End{uid("hall")}, Free_End{1, 1})
	line.parent = uid("den")
	(&line.props.(Line_Props)).label = "path"
	(&line.props.(Line_Props)).bends = []Line_Bend{{1, 1}, {2, 2}}
	expected := OBJECT_ALLOWANCE_BYTES + OBJECT_ID_BYTES + OBJECT_ID_BYTES + 7 + 4 + 2 * size_of(Line_End) + OBJECT_ID_BYTES + 2 * size_of(Line_Bend)
	testing.expect_value(t, object_bytes(line), expected)
}

@(test)
an_add_past_the_state_quota_is_refused_and_leaves_nothing :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.chamber_state_bytes = 10000
	chamber, client := op_chamber(t, &double, &chambers)

	_, _, first := submit_op(&chambers, chamber.id, client, add_op("op-1", written_note(uid("a"), 6000)))
	testing.expect_value(t, first, Op_Rejection.none)
	bytes_before, seq_before := chamber.object_bytes, chamber.seq

	seq, _, second := submit_op(&chambers, chamber.id, client, add_op("op-2", written_note(uid("b"), 6000)))

	testing.expect(t, seq == nil)
	testing.expect_value(t, second, Op_Rejection.state_quota_exceeded)
	testing.expect(t, uid("b") not_in chamber.objects)
	testing.expect_value(t, chamber.object_bytes, bytes_before)
	testing.expect_value(t, chamber.seq, seq_before)
	testing.expect_value(t, len(double.appended), 1)
	expect_indexes_follow_objects(t, chamber)

	chambers.quotas.chamber_state_bytes = 20000
	retried, _, applied := submit_op(&chambers, chamber.id, client, add_op("op-2", written_note(uid("b"), 6000)))
	testing.expect_value(t, applied, Op_Rejection.none)
	testing.expect_value(t, retried.?, seq_before + 1)
}

@(test)
an_update_past_the_state_quota_is_rolled_back :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.chamber_state_bytes = 10000
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_room(uid("hall"), 0, 0)))
	submit_op(&chambers, chamber.id, client, add_op("op-2", parented_note(uid("scrap"), uid("hall"), 1, 1)))
	bytes_before := chamber.object_bytes

	_, _, rejection := submit_op(&chambers, chamber.id, client, text_op("op-3", uid("scrap"), 12000))

	testing.expect_value(t, rejection, Op_Rejection.state_quota_exceeded)
	testing.expect_value(t, chamber.objects[uid("scrap")].props.(Note_Props).text, "text")
	testing.expect_value(t, chamber.objects[uid("scrap")].parent, uid("hall"))
	testing.expect_value(t, chamber.object_bytes, bytes_before)
	testing.expect_value(t, len(double.appended), 2)
	expect_indexes_follow_objects(t, chamber)
}

@(test)
a_batch_is_judged_by_the_state_it_leaves :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.chamber_state_bytes = 10000
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", written_note(uid("old"), 6000)))

	_, _, swapped := submit_op(&chambers, chamber.id, client, batch_op("b-1", add_op("", written_note(uid("new"), 6000)), Op{type = .delete, id = uid("old")}))
	testing.expect_value(t, swapped, Op_Rejection.none)
	testing.expect(t, uid("new") in chamber.objects)
	testing.expect(t, uid("old") not_in chamber.objects)

	bytes_before := chamber.object_bytes
	_, _, grown := submit_op(&chambers, chamber.id, client, batch_op("b-2", Op{type = .delete, id = uid("new")}, add_op("", written_note(uid("c"), 6000)), add_op("", written_note(uid("d"), 6000))))

	testing.expect_value(t, grown, Op_Rejection.state_quota_exceeded)
	testing.expect(t, uid("new") in chamber.objects)
	testing.expect(t, uid("c") not_in chamber.objects)
	testing.expect(t, uid("d") not_in chamber.objects)
	testing.expect_value(t, chamber.object_bytes, bytes_before)
	testing.expect_value(t, len(double.appended), 2)
	expect_indexes_follow_objects(t, chamber)
}

@(test)
an_op_rejection_comes_before_the_state_quota :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.chamber_state_bytes = 10000
	chamber, client := op_chamber(t, &double, &chambers)

	_, _, invalid := submit_op(&chambers, chamber.id, client, batch_op("b-1", add_op("", written_note(uid("a"), 12000)), add_op("", parented_note(uid("stray"), "nowhere", 0, 0))))
	testing.expect_value(t, invalid, Op_Rejection.parent_not_container)

	chambers.quotas.objects_per_chamber = 1
	_, _, crowded := submit_op(&chambers, chamber.id, client, batch_op("b-2", add_op("", written_note(uid("a"), 12000)), add_op("", written_note(uid("b"), 1))))
	testing.expect_value(t, crowded, Op_Rejection.object_quota_exceeded)

	testing.expect_value(t, len(chamber.objects), 0)
	testing.expect_value(t, chamber.object_bytes, 0)
}

@(test)
a_chamber_over_the_state_quota_takes_ops_that_do_not_grow_it :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.chamber_state_bytes = 20000
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", written_note(uid("big"), 12000)))
	chambers.quotas.chamber_state_bytes = 10000

	_, _, moved := submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .update, id = uid("big"), kind = .note, patch = Object_Patch{x = 50, y = 60}})
	testing.expect_value(t, moved, Op_Rejection.none)
	testing.expect_value(t, chamber.objects[uid("big")].x, 50)

	_, _, rewritten := submit_op(&chambers, chamber.id, client, text_op("op-3", uid("big"), 12000))
	testing.expect_value(t, rewritten, Op_Rejection.none)

	_, _, shortened := submit_op(&chambers, chamber.id, client, text_op("op-4", uid("big"), 11000))
	testing.expect_value(t, shortened, Op_Rejection.none)

	_, _, lengthened := submit_op(&chambers, chamber.id, client, text_op("op-5", uid("big"), 11001))
	testing.expect_value(t, lengthened, Op_Rejection.state_quota_exceeded)

	_, _, added := submit_op(&chambers, chamber.id, client, add_op("op-6", test_note(uid("small"))))
	testing.expect_value(t, added, Op_Rejection.state_quota_exceeded)

	_, _, deleted := submit_op(&chambers, chamber.id, client, Op{op_id = "op-7", type = .delete, id = uid("big")})
	testing.expect_value(t, deleted, Op_Rejection.none)
	testing.expect_value(t, len(chamber.objects), 0)
}

@(test)
an_image_is_over_the_pixel_quota_by_its_area_without_overflowing :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.image_pixels = 10000

	testing.expect_value(t, image_pixels_rejection(&chambers, Pixel_Box{100, 100}), Image_Rejection.none)
	testing.expect_value(t, image_pixels_rejection(&chambers, Pixel_Box{101, 100}), Image_Rejection.too_large)
	testing.expect_value(t, image_pixels_rejection(&chambers, Pixel_Box{1, 10001}), Image_Rejection.too_large)
	testing.expect_value(t, image_pixels_rejection(&chambers, Pixel_Box{4294967295, 4294967295}), Image_Rejection.too_large)

	chambers.quotas.image_pixels = max(int)
	testing.expect_value(t, image_pixels_rejection(&chambers, Pixel_Box{4294967295, 4294967295}), Image_Rejection.too_large)
	testing.expect_value(t, image_pixels_rejection(&chambers, Pixel_Box{65535, 65535}), Image_Rejection.none)
}
