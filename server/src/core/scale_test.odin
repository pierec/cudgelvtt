package core

import "core:strings"
import "core:testing"

scaled_frame :: proc(id: string, square_scale: Maybe(Scale) = nil, hex_scale: Maybe(Scale) = nil) -> Object {
	frame := test_frame(id)
	props := frame.props.(Frame_Props)
	props.square_scale, props.hex_scale = square_scale, hex_scale
	frame.props = props

	return frame
}

// A meta patch's listing of a scale: the scale to set, or nil to clear it.
listing :: proc(scale: Maybe(Scale)) -> Maybe(Maybe(Scale)) {
	return scale
}

scale_op :: proc(op_id: string, square_scale: Maybe(Maybe(Scale)) = nil, hex_scale: Maybe(Maybe(Scale)) = nil) -> Op {
	return Op{op_id = op_id, type = .meta, meta = Meta_Patch{square_scale = square_scale, hex_scale = hex_scale}}
}

INVALID_SCALES :: []Scale{{0, "ft"}, {-5, "ft"}, {5, ""}, {5, "   "}, {5, "leagues by nights"}, {5, "f\at"}, {5, "f t"}, {5, "f\u0085t"}}

@(test)
a_new_chamber_has_no_scales :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	testing.expect_value(t, double.created[0].meta.square_scale, nil)
	testing.expect_value(t, double.created[0].meta.hex_scale, nil)

	snapshot, _, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "a", "A"}, Event_Sink{}, context.temp_allocator)

	testing.expect_value(t, snapshot.meta.square_scale, nil)
	testing.expect_value(t, snapshot.meta.hex_scale, nil)
}

@(test)
a_meta_patch_sets_a_scale_with_its_unit_trimmed :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	log: Sink_Log
	log.ops = make([dynamic]Op_Applied, context.temp_allocator)
	log.presence = make([dynamic]Presence_Update, context.temp_allocator)
	_, subscriber, _ := subscribe(&chambers, chamber.id, client, Event_Sink{user_data = &log, deliver = record_event}, context.temp_allocator)

	seq, _, rejection := submit_op(&chambers, chamber.id, client, scale_op("op-1", square_scale = listing(Scale{5, "  ft  "})))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(1))
	testing.expect_value(t, chamber.meta.square_scale, Scale{5, "ft"})
	testing.expect_value(t, chamber.meta.hex_scale, nil)
	testing.expect_value(t, log.ops[0].op.meta.?.square_scale, listing(Scale{5, "ft"}))
	testing.expect_value(t, log.ops[0].op.meta.?.hex_scale, nil)
	testing.expect_value(t, double.changes[0].meta.?.square_scale, Scale{5, "ft"})

	snapshot, later, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "b", "B"}, Event_Sink{}, context.temp_allocator)
	testing.expect_value(t, snapshot.meta.square_scale, Scale{5, "ft"})

	unsubscribe(&chambers, later)
	unsubscribe(&chambers, subscriber)
}

@(test)
a_listed_nil_clears_one_scale_and_leaves_the_other :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	_, _, rejection := submit_op(&chambers, chamber.id, client, scale_op("set", listing(Scale{5, "ft"}), listing(Scale{6, "mi"})))
	testing.expect_value(t, rejection, Op_Rejection.none)

	_, _, rejection = submit_op(&chambers, chamber.id, client, scale_op("clear", square_scale = listing(nil)))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.meta.square_scale, nil)
	testing.expect_value(t, chamber.meta.hex_scale, Scale{6, "mi"})
	testing.expect_value(t, double.appended[1].op.meta.?.square_scale, listing(nil))
	testing.expect_value(t, double.appended[1].op.meta.?.hex_scale, nil)
	testing.expect_value(t, double.changes[1].meta.?.square_scale, nil)
	testing.expect_value(t, double.changes[1].meta.?.hex_scale, Scale{6, "mi"})
}

@(test)
a_meta_patch_with_an_invalid_scale_changes_nothing :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	_, _, rejection := submit_op(&chambers, chamber.id, client, scale_op("set", square_scale = listing(Scale{5, "ft"})))
	testing.expect_value(t, rejection, Op_Rejection.none)

	for invalid in INVALID_SCALES {
		seq, _, square_rejection := submit_op(&chambers, chamber.id, client, scale_op("square", square_scale = listing(invalid)))
		testing.expectf(t, square_rejection == .invalid_payload, "square scale %v was %v", invalid, square_rejection)
		testing.expect(t, seq == nil)

		_, _, hex_rejection := submit_op(&chambers, chamber.id, client, scale_op("hex", hex_scale = listing(invalid)))
		testing.expectf(t, hex_rejection == .invalid_payload, "hex scale %v was %v", invalid, hex_rejection)
	}

	renamed_with_invalid := Op{op_id = "rename", type = .meta, meta = Meta_Patch{name = "Crypt", square_scale = listing(Scale{0, "ft"})}}
	_, _, rejection = submit_op(&chambers, chamber.id, client, renamed_with_invalid)

	testing.expect_value(t, rejection, Op_Rejection.invalid_payload)
	testing.expect_value(t, chamber.meta.name, DEFAULT_CHAMBER_NAME)
	testing.expect_value(t, chamber.meta.square_scale, Scale{5, "ft"})
	testing.expect_value(t, chamber.meta.hex_scale, nil)
	testing.expect_value(t, chamber.seq, i64(1))
	testing.expect_value(t, len(double.appended), 1)
}

@(test)
a_unit_is_counted_in_characters :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	longest := strings.repeat("é", MAX_SCALE_UNIT_LENGTH, context.temp_allocator)
	too_long := strings.repeat("é", MAX_SCALE_UNIT_LENGTH + 1, context.temp_allocator)

	_, _, rejection := submit_op(&chambers, chamber.id, client, scale_op("longest", square_scale = listing(Scale{1, longest})))
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.meta.square_scale, Scale{1, longest})

	_, _, rejection = submit_op(&chambers, chamber.id, client, scale_op("too-long", square_scale = listing(Scale{1, too_long})))
	testing.expect_value(t, rejection, Op_Rejection.invalid_payload)
}

@(test)
a_frame_carries_its_scales_with_their_units_trimmed :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	_, _, rejection := submit_op(&chambers, chamber.id, client, add_op("add", scaled_frame(uid("crypt"), square_scale = Scale{1.5, " m "})))

	testing.expect_value(t, rejection, Op_Rejection.none)
	stored := chamber.objects[uid("crypt")].props.(Frame_Props)
	testing.expect_value(t, stored.square_scale, Scale{1.5, "m"})
	testing.expect_value(t, stored.hex_scale, nil)
	testing.expect_value(t, double.appended[0].op.object.?.props.(Frame_Props).square_scale, Scale{1.5, "m"})
	testing.expect_value(t, double.changes[0].upserted[0].props.(Frame_Props).square_scale, Scale{1.5, "m"})

	props := stored
	props.square_scale, props.hex_scale = nil, Scale{6, "\tmi"}
	_, _, rejection = submit_op(&chambers, chamber.id, client, Op{op_id = "update", type = .update, id = uid("crypt"), kind = .frame, patch = Object_Patch{props = props}})

	testing.expect_value(t, rejection, Op_Rejection.none)
	updated := chamber.objects[uid("crypt")].props.(Frame_Props)
	testing.expect_value(t, updated.square_scale, nil)
	testing.expect_value(t, updated.hex_scale, Scale{6, "mi"})
	testing.expect_value(t, double.appended[1].op.patch.?.props.(Frame_Props).hex_scale, Scale{6, "mi"})
}

@(test)
a_frame_with_an_invalid_scale_is_rejected :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	_, _, rejection := submit_op(&chambers, chamber.id, client, add_op("add", scaled_frame(uid("crypt"), square_scale = Scale{1.5, "m"})))
	testing.expect_value(t, rejection, Op_Rejection.none)

	for invalid in INVALID_SCALES {
		_, _, added := submit_op(&chambers, chamber.id, client, add_op("add-invalid", scaled_frame(uid("ward"), hex_scale = invalid)))
		testing.expectf(t, added == .invalid_payload, "adding hex scale %v was %v", invalid, added)

		props := scaled_frame(uid("crypt"), square_scale = invalid).props
		_, _, updated := submit_op(&chambers, chamber.id, client, Op{op_id = "update-invalid", type = .update, id = uid("crypt"), kind = .frame, patch = Object_Patch{props = props}})
		testing.expectf(t, updated == .invalid_payload, "updating to square scale %v was %v", invalid, updated)
	}

	testing.expect(t, uid("ward") not_in chamber.objects)
	testing.expect_value(t, chamber.objects[uid("crypt")].props.(Frame_Props).square_scale, Scale{1.5, "m"})
	testing.expect_value(t, len(double.appended), 1)
}

@(test)
a_chamber_stored_before_scales_loads_unchanged :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	keep := test_frame(uid("keep"))
	double.projected = {keep}
	append(&double.created, Stored_Chamber{id = "ABCDEFGH", meta = Chamber_Meta{name = "Old vault", skull = true}, seq = 4})

	chamber, loaded := ensure_chamber_loaded(&chambers, "ABCDEFGH")
	testing.expect(t, loaded)

	testing.expect_value(t, chamber.meta, Chamber_Meta{name = "Old vault", skull = true})
	testing.expect_value(t, chamber.seq, i64(4))
	testing.expect_value(t, chamber.objects[uid("keep")].props.(Frame_Props), keep.props.(Frame_Props))
	testing.expect_value(t, chamber.object_bytes, object_bytes(keep))

	snapshot, subscriber, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "a", "A"}, Event_Sink{}, context.temp_allocator)
	testing.expect_value(t, snapshot.meta, Chamber_Meta{name = "Old vault", skull = true})

	unsubscribe(&chambers, subscriber)
}

@(test)
a_frames_scale_units_count_toward_its_bytes :: proc(t: ^testing.T) {
	plain := test_frame(uid("keep"))
	scaled := scaled_frame(uid("keep"), Scale{1.5, "m"}, Scale{6, "leagues"})

	testing.expect_value(t, object_bytes(scaled), object_bytes(plain) + len("m") + len("leagues"))
}
