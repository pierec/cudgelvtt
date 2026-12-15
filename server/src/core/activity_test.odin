package core

import "core:strings"
import "core:testing"

Activity_Record :: struct {
	activity:   Activity,
	chamber_id: string,
	member:     Peer,
	previous:   string,
}

@(thread_local)
activity_records: [dynamic]Activity_Record

reporting_chambers :: proc(double: ^Storage_Double) -> Chambers {
	chambers := test_chambers(double, 10)
	activity_records = make([dynamic]Activity_Record, context.temp_allocator)
	chambers.report = proc(activity: Activity, chamber_id: string, member: Peer, previous_name: string) {
		copied := Peer{strings.clone(member.client_id, context.temp_allocator), strings.clone(member.name, context.temp_allocator)}
		append(&activity_records, Activity_Record{activity, strings.clone(chamber_id, context.temp_allocator), copied, strings.clone(previous_name, context.temp_allocator)})
	}

	return chambers
}

@(test)
creating_a_chamber_is_reported :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := reporting_chambers(&double)
	created, _ := created_chamber(t, &double, &chambers)

	testing.expect_value(t, len(activity_records), 1)
	testing.expect_value(t, activity_records[0], Activity_Record{.chamber_created, created.id, {}, ""})
}

@(test)
an_accepted_join_is_reported_with_the_new_member :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := reporting_chambers(&double)
	created, _ := created_chamber(t, &double, &chambers)

	client, _ := join_chamber(&chambers, created.obol, allocator = context.temp_allocator)

	testing.expect_value(t, len(activity_records), 2)
	testing.expect_value(t, activity_records[1], Activity_Record{.member_joined, created.id, Peer{client.client_id, client.name}, ""})
}

@(test)
a_refused_obol_names_the_chamber_it_was_refused_for :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := reporting_chambers(&double)
	created, _ := created_chamber(t, &double, &chambers)
	lowercase_id := strings.to_lower(created.id, context.temp_allocator)

	Refusal :: struct {
		obol:     string,
		expected: Maybe(string),
		named:    string,
	}

	refusals := []Refusal {
		{strings.concatenate({created.id, "-222222222"}, context.temp_allocator), nil, created.id},
		{strings.concatenate({created.id, "-WRONGWRNG"}, context.temp_allocator), nil, ""},
		{"WRONGWRNG", nil, ""},
		{"22222222-222222222", nil, ""},
		{strings.concatenate({created.id, "-222222222"}, context.temp_allocator), lowercase_id, created.id},
		{"WRONGWRNG", lowercase_id, created.id},
		{"22222222-222222222", lowercase_id, created.id},
	}

	for refusal in refusals {
		clear(&activity_records)

		_, rejection := join_chamber(&chambers, refusal.obol, refusal.expected, context.temp_allocator)

		testing.expect_value(t, rejection, Join_Rejection.invalid_obol)
		testing.expect_value(t, len(activity_records), 1)
		testing.expectf(t, activity_records[0] == Activity_Record{.obol_rejected, refusal.named, {}, ""}, "%v reported %v", refusal, activity_records[0])
	}
}

@(test)
another_chambers_obol_at_a_chambers_path_is_refused_for_the_paths_chamber :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := reporting_chambers(&double)
	chambers.random_bytes = counting_random
	counted_draws = 0
	keep, keep_rejection := create_chamber(&chambers, nil, context.temp_allocator)
	hall, hall_rejection := create_chamber(&chambers, nil, context.temp_allocator)
	testing.expect_value(t, keep_rejection, Creation_Rejection.none)
	testing.expect_value(t, hall_rejection, Creation_Rejection.none)
	testing.expect(t, keep.id != hall.id)
	clear(&activity_records)

	_, rejection := join_chamber(&chambers, hall.obol, keep.id, context.temp_allocator)

	testing.expect_value(t, rejection, Join_Rejection.invalid_obol)
	testing.expect_value(t, len(activity_records), 1)
	if len(activity_records) == 1 {
		testing.expect_value(t, activity_records[0], Activity_Record{.obol_rejected, keep.id, {}, ""})
	}
}

@(test)
a_join_through_an_unknown_chamber_reports_no_refused_obol :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := reporting_chambers(&double)
	created, _ := created_chamber(t, &double, &chambers)
	clear(&activity_records)

	_, rejection := join_chamber(&chambers, created.obol, "22222222", context.temp_allocator)

	testing.expect_value(t, rejection, Join_Rejection.unknown_chamber)
	testing.expect_value(t, len(activity_records), 0)
}

@(test)
only_a_members_first_and_last_connections_are_reported :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := reporting_chambers(&double)
	chamber := joined_chamber(t, &double, &chambers)
	alice := Client{chamber.id, "client-a", "Al \"the bold\""}

	clear(&activity_records)
	_, first, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{}, context.temp_allocator)
	_, second, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{}, context.temp_allocator)
	unsubscribe(&chambers, first)

	testing.expect_value(t, len(activity_records), 1)
	testing.expect_value(t, activity_records[0], Activity_Record{.member_present, chamber.id, Peer{alice.client_id, alice.name}, ""})

	unsubscribe(&chambers, second)

	testing.expect_value(t, len(activity_records), 2)
	testing.expect_value(t, activity_records[1], Activity_Record{.member_absent, chamber.id, Peer{alice.client_id, alice.name}, ""})
}

@(test)
a_rename_while_away_is_reported_with_both_names :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := reporting_chambers(&double)
	chamber := joined_chamber(t, &double, &chambers)
	alice := Client{chamber.id, "client-a", "Alice"}

	clear(&activity_records)
	rename_member(&chambers, alice, "  Ann ", context.temp_allocator)
	rename_member(&chambers, alice, "ALICE", context.temp_allocator)

	testing.expect_value(t, len(activity_records), 2)
	testing.expect_value(t, activity_records[0], Activity_Record{.member_renamed, chamber.id, Peer{"client-a", "Ann"}, "Alice"})
	testing.expect_value(t, activity_records[1], Activity_Record{.member_renamed, chamber.id, Peer{"client-a", "ALICE"}, "Alice"})
}

@(test)
a_connected_members_rename_is_reported_even_to_the_same_name :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := reporting_chambers(&double)
	chamber := joined_chamber(t, &double, &chambers)
	sink_log: Sink_Log
	sink_log.presence = make([dynamic]Presence_Update, context.temp_allocator)
	alice := Client{chamber.id, "client-a", "Alice"}
	_, alice_sub, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{user_data = &sink_log, deliver = record_event}, context.temp_allocator)

	clear(&activity_records)
	alicia, _ := rename_member(&chambers, alice, "Alicia", context.temp_allocator)
	rename_member(&chambers, alicia, "Alicia", context.temp_allocator)
	unsubscribe(&chambers, alice_sub)

	testing.expect_value(t, len(activity_records), 3)
	testing.expect_value(t, activity_records[0], Activity_Record{.member_renamed, chamber.id, Peer{"client-a", "Alicia"}, "Alice"})
	testing.expect_value(t, activity_records[1], Activity_Record{.member_renamed, chamber.id, Peer{"client-a", "Alicia"}, "Alicia"})
	testing.expect_value(t, activity_records[2].activity, Activity.member_absent)
}

@(test)
a_refused_rename_is_not_reported :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := reporting_chambers(&double)
	chamber := joined_chamber(t, &double, &chambers)
	alice := Client{chamber.id, "client-a", "Alice"}
	bob := Client{chamber.id, "client-b", "Bob"}
	_, _, _ = subscribe(&chambers, chamber.id, alice, Event_Sink{}, context.temp_allocator)

	clear(&activity_records)
	_, invalid := rename_member(&chambers, bob, "", context.temp_allocator)
	_, taken := rename_member(&chambers, bob, "Alice", context.temp_allocator)

	testing.expect_value(t, invalid, Rename_Rejection.invalid_display_name)
	testing.expect_value(t, taken, Rename_Rejection.name_taken)
	testing.expect_value(t, len(activity_records), 0)
}
