package core

import "core:fmt"
import "core:slice"
import "core:strings"
import "core:testing"
import "core:time"

test_note :: proc(id: string, x: f64 = 1, y: f64 = 2) -> Object {
	return Object{id = id, kind = .note, x = x, y = y, w = 30, h = 40, props = Note_Props{"text", "#ff0000", 12}}
}

add_op :: proc(op_id: string, object: Object, assign_z := true) -> Op {
	return Op{op_id = op_id, type = .add, object = object, assign_z = assign_z}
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

	first, _ := submit_op(&chambers, chamber, client, add_op("op-1", test_note("a")))
	second, rejection := submit_op(&chambers, chamber, client, add_op("op-2", test_note("b")))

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
	submit_op(&chambers, chamber, client, add_op("op-1", note, assign_z = false))

	testing.expect_value(t, chamber.objects["a"].z, 7)
}

@(test)
a_live_id_cannot_be_added_twice_but_a_deleted_one_can :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_note("a")))
	duplicate, rejection := submit_op(&chambers, chamber, client, add_op("op-2", test_note("a")))

	testing.expect_value(t, rejection, Op_Rejection.duplicate_id)
	testing.expect(t, duplicate == nil)

	submit_op(&chambers, chamber, client, Op{op_id = "op-3", type = .delete, id = "a"})
	_, rejection = submit_op(&chambers, chamber, client, add_op("op-4", test_note("a")))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.seq, i64(3))
}

@(test)
an_update_replaces_only_listed_fields :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_note("a")))
	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "op-2", type = .update, id = "a", patch = Object_Patch{x = 9}})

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

	submit_op(&chambers, chamber, client, add_op("op-1", test_note("a")))
	submit_op(&chambers, chamber, client, Op{op_id = "op-2", type = .update, id = "a", patch = Object_Patch{props = Note_Props{"new", "#0000ff", 14}}})

	testing.expect_value(t, chamber.objects["a"].props.(Note_Props), Note_Props{"new", "#0000ff", 14})
}

@(test)
props_of_another_kind_are_invalid :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_note("a")))
	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "op-2", type = .update, id = "a", patch = Object_Patch{props = Shape_Props{.rect, "#0000ff"}}})

	testing.expect_value(t, rejection, Op_Rejection.invalid_payload)
	testing.expect_value(t, chamber.seq, i64(1))
}

@(test)
a_patch_naming_an_immutable_field_is_rejected :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_note("a")))

	for field in Immutable_Field {
		_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "op-2", type = .update, id = "a", patch = Object_Patch{named_immutable = {field}}})
		testing.expect_value(t, rejection, Op_Rejection.immutable_field)
	}
}

@(test)
an_update_or_delete_of_an_unknown_id_is_a_no_op :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	updated, update_rejection := submit_op(&chambers, chamber, client, Op{op_id = "op-1", type = .update, id = "nowhere", patch = Object_Patch{x = 1}})
	deleted, delete_rejection := submit_op(&chambers, chamber, client, Op{op_id = "op-2", type = .delete, id = "nowhere"})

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
		_, rejection := submit_op(&chambers, chamber, client, add_op("op-1", note))
		testing.expect_value(t, rejection, Op_Rejection.invalid_size)
	}

	corridor := Object{id = "c", kind = .corridor, w = 1, props = Corridor_Props{width = 10}}
	_, rejection := submit_op(&chambers, chamber, client, add_op("op-2", corridor))
	testing.expect_value(t, rejection, Op_Rejection.invalid_size)

	submit_op(&chambers, chamber, client, add_op("op-3", test_note("a")))
	_, rejection = submit_op(&chambers, chamber, client, Op{op_id = "op-4", type = .update, id = "a", patch = Object_Patch{h = 0}})
	testing.expect_value(t, rejection, Op_Rejection.invalid_size)
	testing.expect_value(t, chamber.objects["a"].h, 40)
}

@(test)
clear_removes_every_object :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_note("a")))
	submit_op(&chambers, chamber, client, add_op("op-2", test_note("b")))
	seq, rejection := submit_op(&chambers, chamber, client, Op{op_id = "op-3", type = .clear})

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(3))
	testing.expect_value(t, len(chamber.objects), 0)
	testing.expect(t, double.changes[2].cleared)
}

@(test)
a_retried_op_answers_its_original_seq_without_applying_again :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	first, _ := submit_op(&chambers, chamber, client, add_op("op-1", test_note("a")))
	retried, rejection := submit_op(&chambers, chamber, client, add_op("op-1", test_note("a")))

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

	first, _ := submit_op(&chambers, chamber, alice, add_op("op-1", test_note("a")))
	second, _ := submit_op(&chambers, chamber, bob, add_op("op-1", test_note("b")))

	testing.expect_value(t, first.?, i64(1))
	testing.expect_value(t, second.?, i64(2))
}

@(test)
rejected_and_no_op_submissions_are_not_remembered :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	orphan := test_note("a")
	orphan.parent = "hall"
	_, rejection := submit_op(&chambers, chamber, client, add_op("op-1", orphan))
	testing.expect_value(t, rejection, Op_Rejection.parent_not_room)

	no_op, _ := submit_op(&chambers, chamber, client, Op{op_id = "op-2", type = .delete, id = "hall"})
	testing.expect(t, no_op == nil)

	hall := Object{id = "hall", kind = .room, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect}}
	submit_op(&chambers, chamber, client, add_op("op-3", hall))

	added, _ := submit_op(&chambers, chamber, client, add_op("op-1", orphan))
	deleted, _ := submit_op(&chambers, chamber, client, Op{op_id = "op-2", type = .delete, id = "a"})

	testing.expect_value(t, added.?, i64(2))
	testing.expect_value(t, deleted.?, i64(3))
}

@(test)
a_parent_must_name_a_live_room :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_note("scrap")))

	child := test_note("a")
	child.parent = "scrap"
	_, rejection := submit_op(&chambers, chamber, client, add_op("op-2", child))
	testing.expect_value(t, rejection, Op_Rejection.parent_not_room)

	submit_op(&chambers, chamber, client, add_op("op-3", test_note("a")))
	_, rejection = submit_op(&chambers, chamber, client, Op{op_id = "op-4", type = .update, id = "a", patch = Object_Patch{parent = "nowhere", x = 0.0, y = 0.0}})
	testing.expect_value(t, rejection, Op_Rejection.parent_not_room)
	testing.expect_value(t, chamber.objects["a"].parent, "")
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

	recent, _ := submit_op(&chambers, chamber, client, Op{op_id = "op-2", type = .clear})
	expired, _ := submit_op(&chambers, chamber, client, Op{op_id = "op-1", type = .clear})

	testing.expect_value(t, recent.?, i64(2))
	testing.expect_value(t, expired.?, i64(3))
}

@(test)
a_client_remembers_only_its_latest_ops :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, alice := op_chamber(t, &double, &chambers)
	bob := Client{chamber.id, "b", "B"}

	submit_op(&chambers, chamber, bob, Op{op_id = "op-0", type = .clear})
	for index in 1 ..= RECENT_OPS_PER_CLIENT + 1 {
		submit_op(&chambers, chamber, alice, Op{op_id = fmt.tprintf("op-%d", index), type = .clear})
	}

	bobs, _ := submit_op(&chambers, chamber, bob, Op{op_id = "op-0", type = .clear})
	remembered, _ := submit_op(&chambers, chamber, alice, Op{op_id = "op-2", type = .clear})
	forgotten, _ := submit_op(&chambers, chamber, alice, Op{op_id = "op-1", type = .clear})

	testing.expect_value(t, bobs.?, i64(1))
	testing.expect_value(t, remembered.?, i64(3))
	testing.expect_value(t, forgotten.?, i64(RECENT_OPS_PER_CLIENT + 3))
}

@(test)
an_op_is_forgotten_once_it_outlives_the_recent_window :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, Op{op_id = "op-1", type = .clear})

	test_now = time.time_add(test_now, RECENT_OP_LIFETIME)
	remembered, _ := submit_op(&chambers, chamber, client, Op{op_id = "op-1", type = .clear})

	test_now = time.time_add(test_now, time.Millisecond)
	forgotten, _ := submit_op(&chambers, chamber, client, Op{op_id = "op-1", type = .clear})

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

	submit_op(&chambers, chamber, alice, Op{op_id = "op-1", type = .clear})
	test_now = time.time_add(test_now, time.Minute)
	submit_op(&chambers, chamber, bob, Op{op_id = "op-1", type = .clear})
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

	first, _ := submit_op(&chambers, chamber, client, Op{op_id = "op-1", type = .clear})
	retried, retried_rejection := submit_op(&chambers, chamber, client, Op{op_id = "op-1", type = .clear}, MAX_OP_AGE)
	_, stale := submit_op(&chambers, chamber, client, Op{op_id = "op-1", type = .clear}, MAX_OP_AGE + time.Millisecond)
	_, fresh_stale := submit_op(&chambers, chamber, client, Op{op_id = "op-2", type = .clear}, MAX_OP_AGE + time.Millisecond)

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

	_, empty := submit_op(&chambers, chamber, client, Op{op_id = "", type = .clear})
	_, long := submit_op(&chambers, chamber, client, Op{op_id = strings.repeat("o", MAX_OP_ID_BYTES + 1, context.temp_allocator), type = .clear})
	longest, _ := submit_op(&chambers, chamber, client, Op{op_id = strings.repeat("o", MAX_OP_ID_BYTES, context.temp_allocator), type = .clear})

	testing.expect_value(t, empty, Op_Rejection.invalid_payload)
	testing.expect_value(t, long, Op_Rejection.invalid_payload)
	testing.expect_value(t, longest.?, i64(1))
}

@(test)
corridor_points_must_be_valid :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := Object{id = "hall", kind = .room, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect, doors = {{.N, 0.5, 1, ""}}}}
	submit_op(&chambers, chamber, client, add_op("op-1", hall))

	routed :: proc(route: Corridor_Route, width: f64, points: ..Corridor_Point) -> Object {
		cloned := slice.clone(points, context.temp_allocator)
		return Object{id = "c", kind = .corridor, props = Corridor_Props{width = width, route = route, points = cloned}}
	}

	corridor :: proc(width: f64, points: ..Corridor_Point) -> Object {
		return routed(.manual, width, ..points)
	}

	three := []Corridor_Point{Free_Point{0, 0}, Free_Point{1, 1}, Free_Point{2, 2}}

	cases := []struct {
		object:   Object,
		expected: Op_Rejection,
	} {
		{corridor(2, Free_Point{0, 0}), .invalid_corridor},
		{corridor(0, Free_Point{0, 0}, Free_Point{1, 1}), .invalid_corridor},
		{corridor(2, Free_Point{0, 0}, Attached_Point{"hall", .N, 0.5}, Free_Point{1, 1}), .invalid_corridor},
		{corridor(2, Free_Point{0, 0}, Attached_Point{"nowhere", .N, 0.5}), .unknown_attachment_room},
		{corridor(2, Free_Point{0, 0}, Attached_Point{"hall", .N, 1.1}), .t_out_of_range},
		{corridor(2, Free_Point{0, 0}, Attached_Point{"hall", .N, 1}), .none},
		{corridor(2, Free_Point{0, 0}, Door_Attached_Point{"hall", 1}), .none},
		{corridor(2, Door_Attached_Point{"hall", 1}, Free_Point{1, 1}), .none},
		{corridor(2, Free_Point{0, 0}, Door_Attached_Point{"hall", 1}, Free_Point{1, 1}), .invalid_corridor},
		{corridor(2, Free_Point{0, 0}, Door_Attached_Point{"nowhere", 1}), .unknown_attachment_room},
		{corridor(2, Free_Point{0, 0}, Door_Attached_Point{"hall", 7}), .unknown_attachment_door},
		{routed(.straight, 2, ..three), .invalid_corridor},
		{routed(.elbow, 2, ..three), .invalid_corridor},
		{routed(.manual, 2, ..three), .none},
		{routed(.elbow, 2, Free_Point{0, 0}, Free_Point{1, 1}), .none},
	}

	for entry, index in cases {
		_, rejection := submit_op(&chambers, chamber, client, add_op(fmt.tprintf("op-c%d", index), entry.object))
		testing.expectf(t, rejection == entry.expected, "case %d: expected %v, got %v", index, entry.expected, rejection)
		delete_key(&chamber.objects, "c")
	}
}

@(test)
a_grid_period_must_be_positive :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	for period in ([]f64{0, -5}) {
		seq, rejection := submit_op(&chambers, chamber, client, Op{op_id = "op", type = .meta, meta = Meta_Patch{grid_period = period}})
		testing.expect_value(t, rejection, Op_Rejection.invalid_grid_period)
		testing.expect(t, seq == nil)
	}

	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "op-ok", type = .meta, meta = Meta_Patch{grid_period = 25.0}})
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.meta.grid_period, 25.0)
}

@(test)
an_image_needs_a_stored_upload_and_storage_to_answer :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	file := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png"
	image := Object{id = "i", kind = .image, w = 10, h = 10, props = Image_Props{file, 10, 10}}

	double.image_outcome = .missing
	_, rejection := submit_op(&chambers, chamber, client, add_op("op-1", image))
	testing.expect_value(t, rejection, Op_Rejection.unknown_image)

	double.image_outcome = .failed
	seq, failed := submit_op(&chambers, chamber, client, add_op("op-2", image))
	testing.expect_value(t, failed, Op_Rejection.storage_failed)
	testing.expect(t, seq == nil)
	testing.expect_value(t, chamber.seq, i64(0))
	testing.expect_value(t, len(double.appended), 0)

	double.image_outcome = .found
	_, accepted := submit_op(&chambers, chamber, client, add_op("op-2", image))
	testing.expect_value(t, accepted, Op_Rejection.none)
}

@(test)
structural_kinds_take_neither_parent_nor_rotation :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := Object{id = "hall", kind = .room, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect}}
	_, accepted := submit_op(&chambers, chamber, client, add_op("op-1", hall))
	testing.expect_value(t, accepted, Op_Rejection.none)

	hut := Object{id = "hut", kind = .room, parent = "hall", w = 4, h = 4, props = Room_Props{color = "#d9d2c3", shape = .rect}}
	_, rejection := submit_op(&chambers, chamber, client, add_op("op-2", hut))
	testing.expect_value(t, rejection, Op_Rejection.room_cannot_have_parent)

	tunnel := Object{id = "tunnel", kind = .corridor, parent = "hall", props = Corridor_Props{points = {Free_Point{0, 0}, Free_Point{1, 1}}, width = 2}}
	_, rejection = submit_op(&chambers, chamber, client, add_op("op-3", tunnel))
	testing.expect_value(t, rejection, Op_Rejection.corridor_cannot_have_parent)

	_, rejection = submit_op(&chambers, chamber, client, Op{op_id = "op-4", type = .update, id = "hall", patch = Object_Patch{rot = 45.0}})
	testing.expect_value(t, rejection, Op_Rejection.rotation_not_allowed)
}

@(test)
a_reparent_patch_needs_both_coordinates :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	_, accepted := submit_op(&chambers, chamber, client, add_op("op-1", test_note("n")))
	testing.expect_value(t, accepted, Op_Rejection.none)

	_, rejection := submit_op(&chambers, chamber, client, Op{op_id = "op-2", type = .update, id = "n", patch = Object_Patch{parent = "", x = 1.0}})
	testing.expect_value(t, rejection, Op_Rejection.parent_without_coordinates)

	_, rejection = submit_op(&chambers, chamber, client, Op{op_id = "op-3", type = .update, id = "n", patch = Object_Patch{parent = "", x = 1.0, y = 2.0}})
	testing.expect_value(t, rejection, Op_Rejection.none)
}

@(test)
doors_need_unique_numbers_but_share_walls_freely :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	same_number := []Door{{.N, 0.2, 1, ""}, {.E, 0.5, 1, ""}}
	_, rejection := submit_op(&chambers, chamber, client, add_op("op-1", Object{id = "a", kind = .room, w = 4, h = 4, props = Room_Props{color = "#d9d2c3", shape = .rect, doors = same_number}}))
	testing.expect_value(t, rejection, Op_Rejection.duplicate_door_number)

	same_side := []Door{{.N, 0.2, 1, ""}, {.N, 0.8, 2, ""}}
	_, rejection = submit_op(&chambers, chamber, client, add_op("op-2", Object{id = "b", kind = .room, w = 4, h = 4, props = Room_Props{color = "#d9d2c3", shape = .ellipse, doors = same_side}}))
	testing.expect_value(t, rejection, Op_Rejection.none)

	_, rejection = submit_op(&chambers, chamber, client, add_op("op-3", Object{id = "c", kind = .room, w = 4, h = 4, props = Room_Props{color = "#d9d2c3", shape = .rect, doors = same_side}}))
	testing.expect_value(t, rejection, Op_Rejection.none)

	_, rejection = submit_op(&chambers, chamber, client, Op{op_id = "op-4", type = .update, id = "c", patch = Object_Patch{props = Room_Props{color = "#d9d2c3", shape = .ellipse, doors = same_side}}})
	testing.expect_value(t, rejection, Op_Rejection.none)
}

@(test)
a_room_delete_releases_its_children_and_attached_corridor_points :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := Object{id = "hall", kind = .room, x = 100, y = 100, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect}}
	scrap := test_note("scrap", 5, 6)
	scrap.parent = "hall"
	points := []Corridor_Point{Attached_Point{"hall", .S, 0.5}, Free_Point{0, 0}, Attached_Point{"hall", .N, 0.5}}
	tunnel := Object{id = "tunnel", kind = .corridor, x = 10, y = 20, props = Corridor_Props{width = 2, route = .manual, points = points}}
	bystander := test_note("bystander")

	for object in ([]Object{hall, scrap, tunnel, bystander}) {
		submit_op(&chambers, chamber, client, add_op(object.id, object))
	}
	submit_op(&chambers, chamber, client, Op{op_id = "op-delete", type = .delete, id = "hall"})

	released := chamber.objects["scrap"]
	testing.expect_value(t, released.parent, "")
	testing.expect_value(t, released.x, 105.0)
	testing.expect_value(t, released.y, 106.0)

	freed := chamber.objects["tunnel"].props.(Corridor_Props).points
	testing.expect_value(t, freed[0].(Free_Point), Free_Point{110, 100})
	testing.expect_value(t, freed[1].(Free_Point), Free_Point{0, 0})
	testing.expect_value(t, freed[2].(Free_Point), Free_Point{110, 80})

	applied, change := double.appended[4], double.changes[4]
	testing.expect_value(t, len(applied.effects), 2)
	testing.expect_value(t, applied.effects[0].id, "scrap")
	testing.expect_value(t, applied.effects[0].patch.parent.?, "")
	testing.expect_value(t, applied.effects[0].patch.x.?, 105.0)
	testing.expect_value(t, applied.effects[1].id, "tunnel")
	testing.expect_value(t, applied.effects[1].patch.props.(Corridor_Props).points[2].(Free_Point), Free_Point{110, 80})

	testing.expect_value(t, len(change.upserted), 2)
	testing.expect_value(t, change.upserted[0].parent, "")
	testing.expect_value(t, change.upserted[1].id, "tunnel")
	testing.expect_value(t, change.removed[0], "hall")
}

@(test)
a_room_delete_frees_door_attached_points_where_the_door_stood :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := Object{id = "hall", kind = .room, x = 300, y = 100, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect, doors = {{.E, 0.5, 1, ""}}}}
	points := []Corridor_Point{Free_Point{0, 0}, Door_Attached_Point{"hall", 1}}
	tunnel := Object{id = "tunnel", kind = .corridor, x = 10, y = 20, props = Corridor_Props{width = 2, route = .straight, points = points}}

	submit_op(&chambers, chamber, client, add_op("op-1", hall))
	submit_op(&chambers, chamber, client, add_op("op-2", tunnel))
	submit_op(&chambers, chamber, client, Op{op_id = "op-delete", type = .delete, id = "hall"})

	testing.expect_value(t, chamber.objects["tunnel"].props.(Corridor_Props).points[1].(Free_Point), Free_Point{330, 90})
	testing.expect_value(t, double.appended[2].effects[0].patch.props.(Corridor_Props).points[1].(Free_Point), Free_Point{330, 90})
}

@(test)
a_room_update_moves_points_off_its_removed_doors_onto_the_wall :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	hall := Object{id = "hall", kind = .room, w = 40, h = 20, props = Room_Props{color = "#d9d2c3", shape = .rect, doors = {{.N, 0.25, 1, ""}, {.E, 0.5, 2, ""}}}}
	removed := []Corridor_Point{Free_Point{0, 0}, Door_Attached_Point{"hall", 1}}
	kept := []Corridor_Point{Door_Attached_Point{"hall", 2}, Free_Point{0, 0}}

	submit_op(&chambers, chamber, client, add_op("op-1", hall))
	submit_op(&chambers, chamber, client, add_op("op-2", Object{id = "b", kind = .corridor, props = Corridor_Props{width = 2, route = .straight, points = removed}}))
	submit_op(&chambers, chamber, client, add_op("op-3", Object{id = "a", kind = .corridor, props = Corridor_Props{width = 2, route = .straight, points = kept}}))

	moved_door := Room_Props{color = "#d9d2c3", shape = .rect, doors = {{.E, 0.1, 2, ""}}}
	submit_op(&chambers, chamber, client, Op{op_id = "op-4", type = .update, id = "hall", patch = Object_Patch{props = moved_door}})

	testing.expect_value(t, chamber.objects["b"].props.(Corridor_Props).points[1].(Attached_Point), Attached_Point{"hall", .N, 0.25})
	testing.expect_value(t, chamber.objects["a"].props.(Corridor_Props).points[0].(Door_Attached_Point), Door_Attached_Point{"hall", 2})

	applied, change := double.appended[3], double.changes[3]
	testing.expect_value(t, len(applied.effects), 1)
	testing.expect_value(t, applied.effects[0].id, "b")
	testing.expect_value(t, applied.effects[0].patch.props.(Corridor_Props).points[1].(Attached_Point), Attached_Point{"hall", .N, 0.25})

	testing.expect_value(t, len(change.upserted), 2)
	testing.expect_value(t, change.upserted[0].id, "hall")
	testing.expect_value(t, change.upserted[1].id, "b")

	submit_op(&chambers, chamber, client, Op{op_id = "op-5", type = .update, id = "hall", patch = Object_Patch{x = 5.0}})
	testing.expect_value(t, len(double.appended[4].effects), 0)
}

@(test)
a_delete_of_anything_but_a_room_has_no_effects :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_note("a")))
	submit_op(&chambers, chamber, client, Op{op_id = "op-2", type = .delete, id = "a"})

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
