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
	appended_at:  [dynamic]time.Time,
	changes:  [dynamic]Projection_Change,
	flushes:  int,
	logged:   []Applied_Op_Id,
	applied_since: time.Time,
	projected: []Object,
	image_outcome: Image_Read,
	unwritten: bool,
	wanted: []string,
	handed: [dynamic]Full_State,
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

double_append :: proc(user_data: rawptr, chamber_id: string, applied: Op_Applied, applied_at: time.Time, change: Projection_Change) {
	double := (^Storage_Double)(user_data)
	append(&double.appended, applied)
	append(&double.appended_at, applied_at)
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

double_wanted_full_states :: proc(user_data: rawptr, allocator: runtime.Allocator) -> []string {
	wanted := (^Storage_Double)(user_data).wanted
	ids := make([]string, len(wanted), allocator)

	for id, index in wanted {
		ids[index] = strings.clone(id, allocator)
	}

	return ids
}

// The core frees the state once this returns, so the double keeps a copy.
double_hand_full_state :: proc(user_data: rawptr, state: Full_State) {
	double := (^Storage_Double)(user_data)

	kept := Full_State {
		chamber_id = strings.clone(state.chamber_id, context.temp_allocator),
		meta       = clone_meta(state.meta, context.temp_allocator),
		seq        = state.seq,
		objects    = make([]Object, len(state.objects), context.temp_allocator),
		recent_ops = make([]Applied_Op_Id, len(state.recent_ops), context.temp_allocator),
	}

	for object, index in state.objects {
		kept.objects[index] = clone_object(object, context.temp_allocator)
	}

	for id, index in state.recent_ops {
		kept.recent_ops[index] = Applied_Op_Id{strings.clone(id.client_id, context.temp_allocator), strings.clone(id.op_id, context.temp_allocator), id.seq, id.applied_at}
	}

	append(&double.handed, kept)
}

fixed_random :: proc(buffer: []byte) {
	for &value, index in buffer {
		value = byte(index % 200)
	}
}

TEST_OBJECT_QUOTA :: 1000
TEST_STATE_QUOTA :: 1 << 20
TEST_REVERT_QUOTA :: 1 << 20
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

test_clock :: proc "contextless" () -> time.Time {
	return test_now
}

test_residency :: proc() -> Residency {
	test_now = time.unix(1_000_000, 0)
	residency_records = make([dynamic]Residency_Record, context.temp_allocator)

	return Residency {
		idle_unload = TEST_IDLE_UNLOAD,
		max_loaded_chambers = 64,
		max_loaded_bytes = 1 << 30,
		report = proc(change: Residency_Change, chamber_id: string) {
			append(&residency_records, Residency_Record{change, chamber_id})
		},
	}
}

test_chambers :: proc(double: ^Storage_Double, limit: int) -> Chambers {
	double.created = make([dynamic]Stored_Chamber, context.temp_allocator)
	double.appended = make([dynamic]Op_Applied, context.temp_allocator)
	double.appended_at = make([dynamic]time.Time, context.temp_allocator)
	double.changes = make([dynamic]Projection_Change, context.temp_allocator)
	double.handed = make([dynamic]Full_State, context.temp_allocator)

	port := Storage_Port {
		user_data          = double,
		count_chambers     = double_count,
		create_chamber     = double_create,
		load_chamber       = double_load,
		load_applied_ops   = double_load_applied_ops,
		load_objects       = double_load_objects,
		append_op          = double_append,
		request_flush      = double_flush,
		open_image         = double_open_image,
		close_image        = double_close_image,
		has_unwritten_ops  = double_has_unwritten_ops,
		wanted_full_states = double_wanted_full_states,
		hand_full_state    = double_hand_full_state,
	}

	chambers: Chambers
	chambers_init(&chambers, port, Quotas{chambers = limit, subscribers_per_chamber = 2, objects_per_chamber = TEST_OBJECT_QUOTA, chamber_state_bytes = TEST_STATE_QUOTA, revert_bytes = TEST_REVERT_QUOTA}, fixed_random, test_clock, test_residency(), context.temp_allocator)

	return chambers
}

@(test)
creation_returns_id_and_obol_from_the_alphabet :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	created, rejection := create_chamber(&chambers, nil, context.temp_allocator)

	testing.expect_value(t, rejection, Creation_Rejection.none)
	testing.expect_value(t, len(created.id), CHAMBER_ID_LENGTH)
	testing.expect_value(t, created.obol[:CHAMBER_ID_LENGTH + 1], strings.concatenate({created.id, OBOL_SEPARATOR}, context.temp_allocator))
	testing.expect_value(t, len(created.obol), OBOL_LENGTH + len(OBOL_SEPARATOR))

	for character in created.id {
		testing.expect(t, strings.contains_rune(CODE_ALPHABET, character))
	}

	for character in created.obol[CHAMBER_ID_LENGTH + 1:] {
		testing.expect(t, strings.contains_rune(CODE_ALPHABET, character))
	}
}

@(test)
chamber_limit_counts_existing_and_created :: proc(t: ^testing.T) {
	double := Storage_Double{existing = 1}
	chambers := test_chambers(&double, 2)

	_, first := create_chamber(&chambers, nil, context.temp_allocator)
	_, second := create_chamber(&chambers, nil, context.temp_allocator)

	testing.expect_value(t, first, Creation_Rejection.none)
	testing.expect_value(t, second, Creation_Rejection.chamber_limit)
}

@(test)
taken_ids_are_retried :: proc(t: ^testing.T) {
	double := Storage_Double{taken = 2}
	chambers := test_chambers(&double, 10)

	_, rejection := create_chamber(&chambers, nil, context.temp_allocator)

	testing.expect_value(t, rejection, Creation_Rejection.none)
	testing.expect_value(t, len(double.created), 1)
}

@(test)
an_omitted_name_gets_the_default :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	_, rejection := create_chamber(&chambers, nil, context.temp_allocator)

	testing.expect_value(t, rejection, Creation_Rejection.none)
	testing.expect_value(t, double.created[0].meta.name, DEFAULT_CHAMBER_NAME)
}

@(test)
a_supplied_name_is_stored_trimmed :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	_, rejection := create_chamber(&chambers, "  The Sunken Vault ", context.temp_allocator)

	testing.expect_value(t, rejection, Creation_Rejection.none)
	testing.expect_value(t, double.created[0].meta.name, "The Sunken Vault")
}

@(test)
name_length_is_counted_in_characters_after_trimming :: proc(t: ^testing.T) {
	cases := []struct {
		name:     string,
		expected: Creation_Rejection,
	} {
		{"", .invalid_name},
		{"   ", .invalid_name},
		{strings.repeat("x", 121, context.temp_allocator), .invalid_name},
		{strings.repeat("x", 120, context.temp_allocator), .none},
		{"Cr\x07ypt", .invalid_name},
		{"Cr\typt", .invalid_name},
		{"Cr\u2028ypt", .invalid_name},
		{"\tCrypt\n", .none},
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
	secret := created.obol[CHAMBER_ID_LENGTH + 1:]

	testing.expect_value(t, stored.obol_hash, hash_obol(secret, stored.salt))
	testing.expect(t, stored.salt != Obol_Salt{})
	testing.expect(t, stored.obol_hash != hash_obol(secret, Obol_Salt{}))
}

created_chamber :: proc(t: ^testing.T, double: ^Storage_Double, chambers: ^Chambers) -> (Created_Chamber, Stored_Chamber) {
	created, rejection := create_chamber(chambers, nil, context.temp_allocator)
	testing.expect_value(t, rejection, Creation_Rejection.none)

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
an_obol_parses_into_its_chamber_id_and_secret :: proc(t: ^testing.T) {
	written := []string{"7K3Q9Z2W-QF4M8XR2T", "7k3q9z2w-qf4m8xr2t", "7K3Q9Z2WQF4M8XR2T", " 7K3Q 9Z2W\tQF4M-8XR2T\n", "7K3-Q9Z2W-QF4-M8X-R2T"}

	for obol in written {
		parsed, ok := parse_obol(obol, context.temp_allocator)

		testing.expect(t, ok)
		testing.expect_value(t, parsed.chamber_id, "7K3Q9Z2W")
		testing.expect_value(t, parsed.secret, "QF4M8XR2T")
	}
}

@(test)
a_malformed_obol_does_not_parse :: proc(t: ^testing.T) {
	written := []string{"", "WRONGWRNG", "7K3Q9Z2W-QF4M8XR2", "7K3Q9Z2W-QF4M8XR2TT", "7K3Q9Z2W-QF4M8XR20", "7K3Q9Z2W_QF4M8XR2T", "7K3Q9Z2W-QF4M8XRéT"}

	for obol in written {
		_, ok := parse_obol(obol, context.temp_allocator)

		testing.expect(t, !ok)
	}
}

@(test)
the_secret_matches_in_any_case :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	created, stored := created_chamber(t, &double, &chambers)
	secret := created.obol[CHAMBER_ID_LENGTH + 1:]

	testing.expect(t, authenticate(stored, secret))
	testing.expect(t, authenticate(stored, strings.to_lower(secret, context.temp_allocator)))
}

@(test)
a_wrong_secret_is_refused :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	created, stored := created_chamber(t, &double, &chambers)
	secret := created.obol[CHAMBER_ID_LENGTH + 1:]

	flipped := transmute([]byte)strings.clone(secret, context.temp_allocator)
	flipped[0] = '2' if flipped[0] != '2' else '3'

	testing.expect(t, !authenticate(stored, string(flipped)))
	testing.expect(t, !authenticate(stored, ""))
	testing.expect(t, !authenticate(stored, secret[:OBOL_SECRET_LENGTH - 1]))
	testing.expect(t, !authenticate(stored, strings.concatenate({secret, "2"}, context.temp_allocator)))
}

@(test)
a_join_mints_a_lost_soul_of_the_obols_chamber :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	created, _ := created_chamber(t, &double, &chambers)

	client, rejection := join_chamber(&chambers, strings.to_lower(created.obol, context.temp_allocator), allocator = context.temp_allocator)

	testing.expect_value(t, rejection, Join_Rejection.none)
	testing.expect_value(t, client.chamber_id, created.id)
	testing.expect(t, is_lost_soul(client.name))
	testing.expect_value(t, len(client.client_id), CLIENT_ID_LENGTH)
}

@(test)
a_join_with_a_bad_obol_is_refused :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	created, _ := created_chamber(t, &double, &chambers)

	written := []string{"WRONGWRNG", "22222222-WRONGWRNG", strings.concatenate({created.id, "-WRONGWRNG"}, context.temp_allocator)}

	for obol in written {
		_, rejection := join_chamber(&chambers, obol, allocator = context.temp_allocator)

		testing.expect_value(t, rejection, Join_Rejection.invalid_obol)
	}
}

@(test)
a_scoped_join_admits_its_own_chamber :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	created, _ := created_chamber(t, &double, &chambers)

	client, rejection := join_chamber(&chambers, created.obol, strings.to_lower(created.id, context.temp_allocator), context.temp_allocator)

	testing.expect_value(t, rejection, Join_Rejection.none)
	testing.expect_value(t, client.chamber_id, created.id)
}

@(test)
a_scoped_join_refuses_an_obol_that_does_not_open_its_chamber :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	keep, _ := created_chamber(t, &double, &chambers)

	secret := keep.obol[len(keep.obol) - OBOL_SECRET_LENGTH:]
	written := []string{strings.concatenate({"22222222-", secret}, context.temp_allocator), "WRONGWRNG", strings.concatenate({keep.id, "-WRONGWRNG"}, context.temp_allocator)}

	for obol in written {
		_, rejection := join_chamber(&chambers, obol, keep.id, context.temp_allocator)

		testing.expect_value(t, rejection, Join_Rejection.invalid_obol)
	}
}

@(test)
a_scoped_join_into_an_unknown_chamber_is_told_so :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	keep, _ := created_chamber(t, &double, &chambers)

	expected_ids := []string{"22222222", "not-an-id", ""}

	for expected in expected_ids {
		testing.expect(t, expected != keep.id)

		_, rejection := join_chamber(&chambers, keep.obol, expected, context.temp_allocator)

		testing.expect_value(t, rejection, Join_Rejection.unknown_chamber)
	}
}

is_lost_soul :: proc(name: string) -> bool {
	if !strings.has_prefix(name, LOST_SOUL_PREFIX) || len(name) != len(LOST_SOUL_PREFIX) + LOST_SOUL_SUFFIX_LENGTH {
		return false
	}

	suffix := name[len(LOST_SOUL_PREFIX):]

	for character in transmute([]byte)suffix {
		if strings.index_byte(CODE_ALPHABET, character) < 0 {
			return false
		}
	}

	return true
}

// Each draw fills the buffer with one byte value, the next draw with the next.
@(thread_local)
counted_draws: int

counting_random :: proc(buffer: []byte) {
	for &value in buffer {
		value = byte(counted_draws)
	}

	counted_draws += 1
}

@(test)
a_lost_soul_is_drawn_again_while_a_connected_member_holds_it :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	_, subscriber, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "first", "lost soul #2222"}, Event_Sink{}, context.temp_allocator)

	counted_draws = 0
	testing.expect_value(t, draw_lost_soul(counting_random, chamber, context.temp_allocator), "Lost soul #3333")

	counted_draws = 1
	testing.expect_value(t, draw_lost_soul(counting_random, chamber, context.temp_allocator), "Lost soul #3333")

	unsubscribe(&chambers, subscriber)
}

@(test)
taken_names_compare_ignoring_case :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	log: Sink_Log
	log.presence = make([dynamic]Presence_Update, context.temp_allocator)
	alice := Client{chamber.id, "client-a", "Alice"}
	bob := Client{chamber.id, "client-b", "Bob"}
	_, alice_sub, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{user_data = &log, deliver = record_event}, context.temp_allocator)
	_, bob_sub, _ := subscribe(&chambers, chamber.id, bob, Event_Sink{user_data = &log, deliver = record_event}, context.temp_allocator)

	for name in ([]string{"Alice", "aLICE", " ALICE "}) {
		_, rejection := rename_member(&chambers, bob, name, context.temp_allocator)
		testing.expect_value(t, rejection, Rename_Rejection.name_taken)
	}

	_, invalid := rename_member(&chambers, bob, "", context.temp_allocator)
	testing.expect_value(t, invalid, Rename_Rejection.invalid_display_name)

	renamed, own := rename_member(&chambers, alice, "ALICE", context.temp_allocator)
	testing.expect_value(t, own, Rename_Rejection.none)
	testing.expect_value(t, renamed.name, "ALICE")

	unsubscribe(&chambers, bob_sub)

	_, freed := rename_member(&chambers, Client{chamber.id, "client-c", "Carol"}, "Bob", context.temp_allocator)
	testing.expect_value(t, freed, Rename_Rejection.none)

	unsubscribe(&chambers, alice_sub)
}

@(test)
connecting_under_a_taken_name_enters_as_a_lost_soul :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	log: Sink_Log
	log.presence = make([dynamic]Presence_Update, context.temp_allocator)
	alice := Client{chamber.id, "client-a", "Alice"}
	first, alice_sub, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{user_data = &log, deliver = record_event}, context.temp_allocator)
	testing.expect_value(t, first.name, "Alice")

	snapshot, other_sub, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "client-b", "ALICE"}, Event_Sink{}, context.temp_allocator)

	testing.expect(t, is_lost_soul(snapshot.name))
	testing.expect_value(t, log.presence[len(log.presence) - 1].name, snapshot.name)
	for peer in snapshot.peers {
		if peer.client_id == "client-b" {
			testing.expect_value(t, peer.name, snapshot.name)
		}
	}

	unsubscribe(&chambers, other_sub)

	again, again_sub, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{}, context.temp_allocator)
	testing.expect_value(t, again.name, "Alice")

	unsubscribe(&chambers, again_sub)
	unsubscribe(&chambers, alice_sub)
}

@(test)
display_name_length_is_counted_in_characters_after_trimming :: proc(t: ^testing.T) {
	cases := []struct {
		name:     string,
		expected: Rename_Rejection,
	} {
		{"", .invalid_display_name},
		{"   ", .invalid_display_name},
		{strings.repeat("x", 41, context.temp_allocator), .invalid_display_name},
		{strings.repeat("x", 40, context.temp_allocator), .none},
		{"Al\x1fice", .invalid_display_name},
		{"Al\u0085ice", .invalid_display_name},
		{"\tAlice\t", .none},
		{strings.repeat("é", 40, context.temp_allocator), .none},
	}

	for test_case in cases {
		double: Storage_Double
		chambers := test_chambers(&double, 10)
		created, _ := created_chamber(t, &double, &chambers)

		_, rejection := rename_member(&chambers, Client{created.id, "client", "Lost soul #1"}, test_case.name, context.temp_allocator)

		testing.expect_value(t, rejection, test_case.expected)
	}
}

Sink_Log :: struct {
	presence: [dynamic]Presence_Update,
	ops:      [dynamic]Op_Applied,
}

record_event :: proc(user_data: rawptr, event: Chamber_Event, _: rawptr) {
	log := (^Sink_Log)(user_data)

	switch typed in event {
	case Op_Applied:
		append(&log.ops, typed)

	case Presence_Update:
		append(&log.presence, typed)

	case Beckon_Sent:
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
	testing.expect_value(t, rejection, Creation_Rejection.none)

	stored, outcome := find_chamber(chambers, created.id, context.temp_allocator)
	testing.expect_value(t, outcome, Chamber_Load.loaded)

	chamber, loaded := ensure_chamber_loaded(chambers, stored.id)
	testing.expect(t, loaded)

	return chamber
}

@(test)
a_loading_chamber_takes_its_stored_objects :: proc(t: ^testing.T) {
	double: Storage_Double
	double.projected = {{id = "scrap", kind = .note, x = 1, y = 2, w = 30, h = 40, z = 3, props = Note_Props{"Scrap", "red", 12, true}}}
	chambers := test_chambers(&double, 10)

	chamber := joined_chamber(t, &double, &chambers)
	snapshot, _, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "client", "Alice"}, Event_Sink{}, context.temp_allocator)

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
	_, alice_sub, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{user_data = &alice_log, deliver = record_event}, context.temp_allocator)

	bob := Client{chamber.id, "client-b", "Bob"}
	snapshot, bob_sub, rejection := subscribe(&chambers, chamber.id, bob, Event_Sink{user_data = &alice_log, deliver = record_event}, context.temp_allocator)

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

	_, first, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{user_data = &log, deliver = record_event}, context.temp_allocator)
	_, second, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{user_data = &log, deliver = record_event}, context.temp_allocator)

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
	sink := Event_Sink{user_data = &log, deliver = record_event}

	_, first, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "a", "A"}, sink, context.temp_allocator)
	_, second, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "b", "B"}, sink, context.temp_allocator)
	_, third, rejection := subscribe(&chambers, chamber.id, Client{chamber.id, "c", "C"}, sink, context.temp_allocator)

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
	_, subscriber, _ := subscribe(&chambers, chamber.id, subscriber_client, Event_Sink{user_data = &log, deliver = record_event}, context.temp_allocator)

	seq, _, rejection := submit_op(&chambers, chamber.id, subscriber_client, Op{op_id = "op-1", type = .meta, meta = Meta_Patch{name = "  Hall  "}})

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
submit_op_stamps_storage_with_the_core_clock :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	pass_time(5 * time.Second)
	_, _, rejection := submit_op(&chambers, chamber.id, Client{chamber.id, "a", "A"}, Op{op_id = "op-1", type = .meta, meta = Meta_Patch{name = "Hall"}})

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, len(double.appended_at), 1)
	testing.expect_value(t, double.appended_at[0], test_now)
}

@(test)
a_new_chamber_starts_with_the_skull_off :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	testing.expect_value(t, chamber.meta.skull, false)

	log: Sink_Log
	log.ops = make([dynamic]Op_Applied, context.temp_allocator)
	log.presence = make([dynamic]Presence_Update, context.temp_allocator)
	member := Client{chamber.id, "a", "A"}
	snapshot, subscriber, _ := subscribe(&chambers, chamber.id, member, Event_Sink{user_data = &log, deliver = record_event}, context.temp_allocator)

	testing.expect_value(t, snapshot.meta.skull, false)
	unsubscribe(&chambers, subscriber)
}

@(test)
a_skull_toggle_is_applied_broadcast_and_projected :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	log: Sink_Log
	log.ops = make([dynamic]Op_Applied, context.temp_allocator)
	log.presence = make([dynamic]Presence_Update, context.temp_allocator)
	member := Client{chamber.id, "a", "A"}
	_, subscriber, _ := subscribe(&chambers, chamber.id, member, Event_Sink{user_data = &log, deliver = record_event}, context.temp_allocator)

	seq, _, rejection := submit_op(&chambers, chamber.id, member, Op{op_id = "skull-on", type = .meta, meta = Meta_Patch{skull = true}})
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(1))
	testing.expect_value(t, chamber.meta.skull, true)
	testing.expect_value(t, log.ops[0].op.meta.?.skull.?, true)
	testing.expect_value(t, double.changes[0].meta.?.skull, true)

	_, _, rejection = submit_op(&chambers, chamber.id, member, Op{op_id = "rename", type = .meta, meta = Meta_Patch{name = "Renamed"}})
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.meta.skull, true)
	testing.expect(t, log.ops[1].op.meta.?.skull == nil)

	_, _, rejection = submit_op(&chambers, chamber.id, member, Op{op_id = "skull-off", type = .meta, meta = Meta_Patch{skull = false}})
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, chamber.meta.skull, false)
	testing.expect_value(t, log.ops[2].op.meta.?.skull.?, false)
	testing.expect_value(t, double.changes[2].meta.?.skull, false)

	unsubscribe(&chambers, subscriber)
}

@(test)
submit_op_rejects_a_name_out_of_range :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	for name in ([]string{"", "   ", "Cr\x00ypt", "Cr\u2029ypt", strings.repeat("x", MAX_CHAMBER_NAME_LENGTH + 1, context.temp_allocator)}) {
		seq, _, rejection := submit_op(&chambers, chamber.id, Client{chamber.id, "a", "A"}, Op{op_id = "op", type = .meta, meta = Meta_Patch{name = name}})

		testing.expect_value(t, rejection, Op_Rejection.invalid_name)
		testing.expect(t, seq == nil)
	}

	testing.expect_value(t, chamber.seq, i64(0))
	testing.expect_value(t, len(double.appended), 0)
}

@(test)
a_rename_reaches_every_connection_and_later_snapshots :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	alice_log, bob_log: Sink_Log
	alice_log.presence = make([dynamic]Presence_Update, context.temp_allocator)
	bob_log.presence = make([dynamic]Presence_Update, context.temp_allocator)
	alice := Client{chamber.id, "client-a", "Alice"}
	_, alice_sub, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{user_data = &alice_log, deliver = record_event}, context.temp_allocator)
	_, bob_sub, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "client-b", "Bob"}, Event_Sink{user_data = &bob_log, deliver = record_event}, context.temp_allocator)

	renamed, rejection := rename_member(&chambers, alice, "  Ann ", context.temp_allocator)

	testing.expect_value(t, rejection, Rename_Rejection.none)
	testing.expect_value(t, renamed.client_id, "client-a")
	testing.expect_value(t, renamed.name, "Ann")

	for log in ([]^Sink_Log{&alice_log, &bob_log}) {
		last := log.presence[len(log.presence) - 1]
		testing.expect_value(t, last.status, Presence_Status.rename)
		testing.expect_value(t, last.client_id, "client-a")
		testing.expect_value(t, last.name, "Ann")
		testing.expect_value(t, last.count, 2)
	}

	unsubscribe(&chambers, bob_sub)
	snapshot, carol_sub, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "client-c", "Carol"}, Event_Sink{user_data = &bob_log, deliver = record_event}, context.temp_allocator)

	names := [dynamic]string{}
	defer delete(names)
	for peer in snapshot.peers {
		append(&names, peer.name)
	}
	testing.expect(t, slice_contains(names[:], "Ann"))
	testing.expect(t, !slice_contains(names[:], "Alice"))

	unsubscribe(&chambers, carol_sub)
	unsubscribe(&chambers, alice_sub)
}

@(private = "file")
slice_contains :: proc(names: []string, wanted: string) -> bool {
	for name in names {
		if name == wanted {
			return true
		}
	}

	return false
}
