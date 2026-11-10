package core

import "base:runtime"
import "core:strings"
import "core:testing"
import "core:time"

Storage_Double :: struct {
	existing: int,
	created:  [dynamic]Stored_Chamber,
	taken:    int,
	loads:    int,
	appended: [dynamic]Op_Applied,
	changes:  [dynamic]Projection_Change,
	flushes:  int,
	logged:   []Applied_Op_Id,
	applied_since: time.Time,
	projected: []Object,
	image_outcome: Image_Read,
	unwritten: bool,
}

double_count :: proc(user_data: rawptr) -> (int, bool) {
	return (^Storage_Double)(user_data).existing, true
}

double_create :: proc(user_data: rawptr, chamber: Stored_Chamber) -> Chamber_Creation {
	double := (^Storage_Double)(user_data)

	if double.taken > 0 {
		double.taken -= 1
		return .id_taken
	}

	append(&double.created, chamber)

	return .created
}

double_load :: proc(user_data: rawptr, id: string, _: runtime.Allocator) -> (Stored_Chamber, Chamber_Load) {
	double := (^Storage_Double)(user_data)
	double.loads += 1

	for chamber in double.created {
		if chamber.id == id {
			return chamber, .loaded
		}
	}

	return {}, .unknown
}

double_load_applied_ops :: proc(user_data: rawptr, _: string, since: time.Time, _: runtime.Allocator) -> ([]Applied_Op_Id, bool) {
	double := (^Storage_Double)(user_data)
	double.applied_since = since

	return double.logged, true
}

double_load_objects :: proc(user_data: rawptr, _: string, _: runtime.Allocator) -> ([]Object, bool) {
	return (^Storage_Double)(user_data).projected, true
}

double_append :: proc(user_data: rawptr, chamber_id: string, applied: Op_Applied, change: Projection_Change) {
	double := (^Storage_Double)(user_data)
	append(&double.appended, applied)
	append(&double.changes, change)
}

double_open_image :: proc(user_data: rawptr, _: string, _: string) -> (Image_Reader, int, Image_Read) {
	return nil, 0, (^Storage_Double)(user_data).image_outcome
}

double_close_image :: proc(_: Image_Reader) {}

double_has_unwritten_ops :: proc(user_data: rawptr, _: string) -> bool {
	return (^Storage_Double)(user_data).unwritten
}

double_flush :: proc(user_data: rawptr) {
	(^Storage_Double)(user_data).flushes += 1
}

fixed_random :: proc(buffer: []byte) {
	for &value, index in buffer {
		value = byte(index % 200)
	}
}

TEST_OBJECT_QUOTA :: 1000
TEST_IDLE_UNLOAD :: 10 * time.Second

Residency_Record :: struct {
	change:     Residency_Change,
	chamber_id: string,
}

// Each test runs on its own thread, so a thread-local clock and record keep tests apart.
@(thread_local)
test_now: time.Time

@(thread_local)
residency_records: [dynamic]Residency_Record

test_residency :: proc() -> Residency {
	test_now = time.unix(1_000_000, 0)
	residency_records = make([dynamic]Residency_Record, context.temp_allocator)

	return Residency {
		idle_unload = TEST_IDLE_UNLOAD,
		max_loaded_chambers = 64,
		max_loaded_bytes = 1 << 30,
		clock = proc "contextless" () -> time.Time {
			return test_now
		},
		report = proc(change: Residency_Change, chamber_id: string) {
			append(&residency_records, Residency_Record{change, chamber_id})
		},
	}
}

test_chambers :: proc(double: ^Storage_Double, limit: int) -> Chambers {
	double.created = make([dynamic]Stored_Chamber, context.temp_allocator)
	double.appended = make([dynamic]Op_Applied, context.temp_allocator)
	double.changes = make([dynamic]Projection_Change, context.temp_allocator)

	chambers: Chambers
	chambers_init(&chambers, Storage_Port{double, double_count, double_create, double_load, double_load_applied_ops, double_load_objects, double_append, double_flush, nil, double_open_image, nil, double_close_image, double_has_unwritten_ops}, Quotas{chambers = limit, subscribers_per_chamber = 2, objects_per_chamber = TEST_OBJECT_QUOTA}, fixed_random, test_residency(), context.temp_allocator)

	return chambers
}

@(test)
creation_returns_id_and_obol_from_the_alphabet :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	created, rejection := create_chamber(&chambers, nil, context.temp_allocator)

	testing.expect_value(t, rejection, Rejection.none)
	testing.expect_value(t, len(created.id), CHAMBER_ID_LENGTH)
	testing.expect_value(t, len(created.obol), OBOL_LENGTH)

	for character in created.id {
		testing.expect(t, strings.contains_rune(CODE_ALPHABET, character))
	}
}

@(test)
chamber_limit_counts_existing_and_created :: proc(t: ^testing.T) {
	double := Storage_Double{existing = 1}
	chambers := test_chambers(&double, 2)

	_, first := create_chamber(&chambers, nil, context.temp_allocator)
	_, second := create_chamber(&chambers, nil, context.temp_allocator)

	testing.expect_value(t, first, Rejection.none)
	testing.expect_value(t, second, Rejection.chamber_limit)
}

@(test)
taken_ids_are_retried :: proc(t: ^testing.T) {
	double := Storage_Double{taken = 2}
	chambers := test_chambers(&double, 10)

	_, rejection := create_chamber(&chambers, nil, context.temp_allocator)

	testing.expect_value(t, rejection, Rejection.none)
	testing.expect_value(t, len(double.created), 1)
}

@(test)
an_omitted_name_gets_the_default :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	_, rejection := create_chamber(&chambers, nil, context.temp_allocator)

	testing.expect_value(t, rejection, Rejection.none)
	testing.expect_value(t, double.created[0].meta.name, DEFAULT_CHAMBER_NAME)
}

@(test)
a_supplied_name_is_stored_trimmed :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	_, rejection := create_chamber(&chambers, "  The Sunken Vault ", context.temp_allocator)

	testing.expect_value(t, rejection, Rejection.none)
	testing.expect_value(t, double.created[0].meta.name, "The Sunken Vault")
}

@(test)
name_length_is_counted_in_characters_after_trimming :: proc(t: ^testing.T) {
	cases := []struct {
		name:     string,
		expected: Rejection,
	} {
		{"", .invalid_name},
		{"   ", .invalid_name},
		{strings.repeat("x", 121, context.temp_allocator), .invalid_name},
		{strings.repeat("x", 120, context.temp_allocator), .none},
		{strings.repeat("é", 120, context.temp_allocator), .none},
		{strings.concatenate({"  ", strings.repeat("x", 120, context.temp_allocator), "  "}, context.temp_allocator), .none},
	}

	for test_case in cases {
		double: Storage_Double
		chambers := test_chambers(&double, 10)

		_, rejection := create_chamber(&chambers, test_case.name, context.temp_allocator)

		testing.expect_value(t, rejection, test_case.expected)
		testing.expect_value(t, len(double.created), 1 if test_case.expected == .none else 0)
	}
}

@(test)
storage_receives_a_salted_hash_of_the_obol :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	created, _ := create_chamber(&chambers, nil, context.temp_allocator)
	stored := double.created[0]

	testing.expect_value(t, stored.obol_hash, hash_obol(created.obol, stored.salt))
	testing.expect(t, stored.salt != Obol_Salt{})
	testing.expect(t, stored.obol_hash != hash_obol(created.obol, Obol_Salt{}))
}

created_chamber :: proc(t: ^testing.T, double: ^Storage_Double, chambers: ^Chambers) -> (Created_Chamber, Stored_Chamber) {
	created, rejection := create_chamber(chambers, nil, context.temp_allocator)
	testing.expect_value(t, rejection, Rejection.none)

	return created, double.created[0]
}

@(test)
a_chamber_is_found_by_any_case_of_its_id :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	created, _ := created_chamber(t, &double, &chambers)

	found, outcome := find_chamber(&chambers, strings.to_lower(created.id, context.temp_allocator), context.temp_allocator)

	testing.expect_value(t, outcome, Chamber_Load.loaded)
	testing.expect_value(t, found.id, created.id)
}

@(test)
a_malformed_id_never_reaches_storage :: proc(t: ^testing.T) {
	ids := []string{"", "../../..", "ABCDEFG", "ABCDEFGHJ", "ABCDEFG0", ".creatin", "ABCD/FGH", "ſBCDEFG"}

	for id in ids {
		double: Storage_Double
		chambers := test_chambers(&double, 10)

		_, outcome := find_chamber(&chambers, id, context.temp_allocator)

		testing.expect_value(t, outcome, Chamber_Load.unknown)
		testing.expect_value(t, double.loads, 0)
	}
}

@(test)
the_obol_matches_in_any_case :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	created, stored := created_chamber(t, &double, &chambers)

	testing.expect(t, authenticate(stored, created.obol))
	testing.expect(t, authenticate(stored, strings.to_lower(created.obol, context.temp_allocator)))
}

@(test)
a_wrong_obol_is_refused :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	created, stored := created_chamber(t, &double, &chambers)

	flipped := transmute([]byte)strings.clone(created.obol, context.temp_allocator)
	flipped[0] = '2' if flipped[0] != '2' else '3'

	testing.expect(t, !authenticate(stored, string(flipped)))
	testing.expect(t, !authenticate(stored, ""))
	testing.expect(t, !authenticate(stored, created.obol[:OBOL_LENGTH - 1]))
	testing.expect(t, !authenticate(stored, strings.concatenate({created.obol, "2"}, context.temp_allocator)))
}

@(test)
a_join_trims_the_display_name :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	created, stored := created_chamber(t, &double, &chambers)

	client, rejection := join_chamber(&chambers, stored, "  Alice  ", created.obol, context.temp_allocator)

	testing.expect_value(t, rejection, Join_Rejection.none)
	testing.expect_value(t, client.chamber_id, created.id)
	testing.expect_value(t, client.name, "Alice")
	testing.expect_value(t, len(client.client_id), CLIENT_ID_LENGTH)
}

@(test)
display_name_length_is_counted_in_characters_after_trimming :: proc(t: ^testing.T) {
	cases := []struct {
		name:     string,
		expected: Join_Rejection,
	} {
		{"", .invalid_display_name},
		{"   ", .invalid_display_name},
		{strings.repeat("x", 41, context.temp_allocator), .invalid_display_name},
		{strings.repeat("x", 40, context.temp_allocator), .none},
		{strings.repeat("é", 40, context.temp_allocator), .none},
	}

	for test_case in cases {
		double: Storage_Double
		chambers := test_chambers(&double, 10)
		created, stored := created_chamber(t, &double, &chambers)

		_, rejection := join_chamber(&chambers, stored, test_case.name, created.obol, context.temp_allocator)

		testing.expect_value(t, rejection, test_case.expected)
	}
}

@(test)
a_wrong_obol_outranks_an_invalid_display_name :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	_, stored := created_chamber(t, &double, &chambers)

	_, rejection := join_chamber(&chambers, stored, "", "WRONGWRNG", context.temp_allocator)

	testing.expect_value(t, rejection, Join_Rejection.invalid_obol)
}

Sink_Log :: struct {
	presence: [dynamic]Presence_Update,
	ops:      [dynamic]Op_Applied,
}

record_event :: proc(user_data: rawptr, event: Chamber_Event) {
	log := (^Sink_Log)(user_data)

	switch typed in event {
	case Op_Applied:
		append(&log.ops, typed)

	case Presence_Update:
		append(&log.presence, typed)
	}
}

// Tests run one thread per chambers value, so they work on the chamber without holding it.
ensure_chamber_loaded :: proc(chambers: ^Chambers, id: string) -> (chamber: ^Chamber, ok: bool) {
	chamber, ok = hold_chamber(chambers, id)
	if ok {
		release_chamber(chambers, chamber)
	}

	return chamber, ok
}

joined_chamber :: proc(t: ^testing.T, double: ^Storage_Double, chambers: ^Chambers) -> ^Chamber {
	created, rejection := create_chamber(chambers, nil, context.temp_allocator)
	testing.expect_value(t, rejection, Rejection.none)

	stored, outcome := find_chamber(chambers, created.id, context.temp_allocator)
	testing.expect_value(t, outcome, Chamber_Load.loaded)

	chamber, loaded := ensure_chamber_loaded(chambers, stored.id)
	testing.expect(t, loaded)

	return chamber
}

@(test)
a_loading_chamber_takes_its_stored_objects :: proc(t: ^testing.T) {
	double: Storage_Double
	double.projected = {{id = "scrap", kind = .note, x = 1, y = 2, w = 30, h = 40, z = 3, props = Note_Props{"Scrap", "red", 12}}}
	chambers := test_chambers(&double, 10)

	chamber := joined_chamber(t, &double, &chambers)
	snapshot, _, _ := subscribe(&chambers, chamber, Client{chamber.id, "client", "Alice"}, Event_Sink{}, context.temp_allocator)

	testing.expect_value(t, len(snapshot.objects), 1)
	testing.expect_value(t, snapshot.objects[0].id, "scrap")
	testing.expect_value(t, snapshot.objects[0].props.(Note_Props).text, "Scrap")
}

@(test)
a_loaded_chamber_is_found_without_storage :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	chamber := joined_chamber(t, &double, &chambers)
	loads_before := double.loads

	found, outcome := find_chamber(&chambers, chamber.id, context.temp_allocator)

	testing.expect_value(t, outcome, Chamber_Load.loaded)
	testing.expect_value(t, found.id, chamber.id)
	testing.expect_value(t, double.loads, loads_before)
}

@(test)
subscribe_snapshots_peers_and_announces_join_once :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	alice_log: Sink_Log
	alice_log.presence = make([dynamic]Presence_Update, context.temp_allocator)
	alice := Client{chamber.id, "client-a", "Alice"}
	_, alice_sub, _ := subscribe(&chambers, chamber, alice, Event_Sink{&alice_log, record_event}, context.temp_allocator)

	bob := Client{chamber.id, "client-b", "Bob"}
	snapshot, bob_sub, rejection := subscribe(&chambers, chamber, bob, Event_Sink{&alice_log, record_event}, context.temp_allocator)

	testing.expect_value(t, rejection, Subscribe_Rejection.none)
	testing.expect_value(t, len(snapshot.peers), 2)
	testing.expect_value(t, snapshot.client_id, "client-b")
	testing.expect_value(t, len(alice_log.presence), 1)
	testing.expect_value(t, alice_log.presence[0].status, Presence_Status.join)
	testing.expect_value(t, alice_log.presence[0].count, 2)

	unsubscribe(&chambers, bob_sub)
	unsubscribe(&chambers, alice_sub)
}

@(test)
second_connection_of_a_client_is_not_announced :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	log: Sink_Log
	log.presence = make([dynamic]Presence_Update, context.temp_allocator)
	alice := Client{chamber.id, "client-a", "Alice"}

	_, first, _ := subscribe(&chambers, chamber, alice, Event_Sink{&log, record_event}, context.temp_allocator)
	_, second, _ := subscribe(&chambers, chamber, alice, Event_Sink{&log, record_event}, context.temp_allocator)

	testing.expect_value(t, len(log.presence), 0)
	testing.expect_value(t, len(chamber.connected), 1)

	unsubscribe(&chambers, second)
	testing.expect_value(t, len(log.presence), 0)

	unsubscribe(&chambers, first)
	testing.expect_value(t, double.flushes, 1)
}

@(test)
the_subscriber_quota_refuses_a_further_connection :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	log: Sink_Log
	log.presence = make([dynamic]Presence_Update, context.temp_allocator)
	sink := Event_Sink{&log, record_event}

	_, first, _ := subscribe(&chambers, chamber, Client{chamber.id, "a", "A"}, sink, context.temp_allocator)
	_, second, _ := subscribe(&chambers, chamber, Client{chamber.id, "b", "B"}, sink, context.temp_allocator)
	_, third, rejection := subscribe(&chambers, chamber, Client{chamber.id, "c", "C"}, sink, context.temp_allocator)

	testing.expect_value(t, rejection, Subscribe_Rejection.subscriber_limit)
	testing.expect(t, third == nil)

	unsubscribe(&chambers, first)
	unsubscribe(&chambers, second)
}

@(test)
submit_op_applies_broadcasts_and_appends :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	log: Sink_Log
	log.ops = make([dynamic]Op_Applied, context.temp_allocator)
	log.presence = make([dynamic]Presence_Update, context.temp_allocator)
	subscriber_client := Client{chamber.id, "a", "A"}
	_, subscriber, _ := subscribe(&chambers, chamber, subscriber_client, Event_Sink{&log, record_event}, context.temp_allocator)

	seq, rejection := submit_op(&chambers, chamber, subscriber_client, Op{op_id = "op-1", type = .meta, meta = Meta_Patch{name = "  Hall  "}})

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(1))
	testing.expect_value(t, chamber.meta.name, "Hall")
	testing.expect_value(t, len(log.ops), 1)
	testing.expect_value(t, log.ops[0].op.meta.?.name.?, "Hall")
	testing.expect_value(t, len(double.appended), 1)
	testing.expect_value(t, double.changes[0].meta.?.name, "Hall")

	unsubscribe(&chambers, subscriber)
}

@(test)
submit_op_rejects_a_name_out_of_range :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	for name in ([]string{"", "   ", strings.repeat("x", MAX_CHAMBER_NAME_LENGTH + 1, context.temp_allocator)}) {
		seq, rejection := submit_op(&chambers, chamber, Client{chamber.id, "a", "A"}, Op{op_id = "op", type = .meta, meta = Meta_Patch{name = name}})

		testing.expect_value(t, rejection, Op_Rejection.invalid_name)
		testing.expect(t, seq == nil)
	}

	testing.expect_value(t, chamber.seq, i64(0))
	testing.expect_value(t, len(double.appended), 0)
}
