package core

import "core:math"
import "core:testing"

@(private = "file")
Beckon_Log :: struct {
	sent:   [dynamic]Beckon_Sent,
	others: int,
}

@(private = "file")
record_beckon :: proc(user_data: rawptr, event: Chamber_Event, _: rawptr) {
	log := (^Beckon_Log)(user_data)

	if sent, is_beckon := event.(Beckon_Sent); is_beckon {
		append(&log.sent, sent)
	} else {
		log.others += 1
	}
}

@(private = "file")
beckon_log :: proc() -> Beckon_Log {
	return Beckon_Log{sent = make([dynamic]Beckon_Sent, context.temp_allocator)}
}

@(test)
beckon_reaches_every_connection_of_other_members_only :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.subscribers_per_chamber = 4
	chamber := joined_chamber(t, &double, &chambers)

	alice_first, alice_second, bob_first, bob_second := beckon_log(), beckon_log(), beckon_log(), beckon_log()
	alice := Client{chamber.id, "client-a", "Alice"}
	bob := Client{chamber.id, "client-b", "Bob"}
	_, alice_sub, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{user_data = &alice_first, deliver = record_beckon}, context.temp_allocator)
	_, alice_again, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{user_data = &alice_second, deliver = record_beckon}, context.temp_allocator)
	_, bob_sub, _ := subscribe(&chambers, chamber.id, bob, Event_Sink{user_data = &bob_first, deliver = record_beckon}, context.temp_allocator)
	_, bob_again, _ := subscribe(&chambers, chamber.id, bob, Event_Sink{user_data = &bob_second, deliver = record_beckon}, context.temp_allocator)

	stale_cookie := Client{chamber.id, "client-a", "Stale"}
	rejection := signal(&chambers, chamber.id, stale_cookie, Beckon{Beckon_Target{id = uid("well"), x = 10.125, y = 20, w = 30, h = 40}})

	testing.expect_value(t, rejection, Signal_Rejection.none)
	testing.expect_value(t, len(alice_first.sent), 0)
	testing.expect_value(t, len(alice_second.sent), 0)

	for log in ([]^Beckon_Log{&bob_first, &bob_second}) {
		testing.expect_value(t, len(log.sent), 1)
		if len(log.sent) != 1 {
			continue
		}

		sent := log.sent[0]
		testing.expect_value(t, sent.client_id, "client-a")
		testing.expect_value(t, sent.name, "Alice")
		testing.expect_value(t, sent.target.id.? or_else "", uid("well"))
		testing.expect_value(t, sent.target.x, 10.125)
		testing.expect_value(t, sent.target.h, 40)
	}

	unsubscribe(&chambers, bob_again)
	unsubscribe(&chambers, bob_sub)
	unsubscribe(&chambers, alice_again)
	unsubscribe(&chambers, alice_sub)
}

@(test)
beckon_takes_no_seq_and_reaches_no_storage :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	alice_log, bob_log := beckon_log(), beckon_log()
	_, alice_sub, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "client-a", "Alice"}, Event_Sink{user_data = &alice_log, deliver = record_beckon}, context.temp_allocator)
	_, bob_sub, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "client-b", "Bob"}, Event_Sink{user_data = &bob_log, deliver = record_beckon}, context.temp_allocator)
	others_before := bob_log.others
	seq_before := chamber.seq
	objects_before := len(chamber.objects)

	rejection := signal(&chambers, chamber.id, Client{chamber.id, "client-a", "Alice"}, Beckon{Beckon_Target{x = 40, y = 30}})

	testing.expect_value(t, rejection, Signal_Rejection.none)
	testing.expect_value(t, len(bob_log.sent), 1)
	testing.expect_value(t, bob_log.others, others_before)
	testing.expect_value(t, chamber.seq, seq_before)
	testing.expect_value(t, len(chamber.objects), objects_before)
	testing.expect_value(t, len(double.appended), 0)
	testing.expect_value(t, len(double.changes), 0)

	unsubscribe(&chambers, bob_sub)
	unsubscribe(&chambers, alice_sub)
}

@(test)
beckon_without_an_open_stream_is_not_connected :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	bob_log := beckon_log()
	_, bob_sub, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "client-b", "Bob"}, Event_Sink{user_data = &bob_log, deliver = record_beckon}, context.temp_allocator)

	rejection := signal(&chambers, chamber.id, Client{chamber.id, "client-a", "Alice"}, Beckon{Beckon_Target{x = 40, y = 30}})

	testing.expect_value(t, rejection, Signal_Rejection.not_connected)
	testing.expect_value(t, len(bob_log.sent), 0)

	unsubscribe(&chambers, bob_sub)
}

@(test)
beckon_refuses_a_malformed_target :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)

	alice_log, bob_log := beckon_log(), beckon_log()
	alice := Client{chamber.id, "client-a", "Alice"}
	_, alice_sub, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{user_data = &alice_log, deliver = record_beckon}, context.temp_allocator)
	_, bob_sub, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "client-b", "Bob"}, Event_Sink{user_data = &bob_log, deliver = record_beckon}, context.temp_allocator)

	malformed := []Beckon_Target {
		{x = math.inf_f64(1), y = 2},
		{x = 1, y = math.nan_f64()},
		{id = uid("a"), x = 1, y = 2, w = -1, h = 3},
		{id = uid("a"), x = 1, y = 2, w = 1, h = math.inf_f64(1)},
		{id = "", x = 1, y = 2, w = 1, h = 1},
		{id = "a", x = 1, y = 2, w = 1, h = 1},
		{id = "0F8FAD5B-D9CB-469F-A165-70867728950E", x = 1, y = 2, w = 1, h = 1},
		{x = 1, y = 2, w = 4, h = 0},
		{x = 1, y = 2, w = 0, h = 4},
	}

	for target in malformed {
		testing.expect_value(t, signal(&chambers, chamber.id, alice, Beckon{target}), Signal_Rejection.invalid_payload)
	}

	testing.expect_value(t, len(bob_log.sent), 0)

	accepted := []Beckon_Target{{id = uid("ghost"), x = -5, y = 0, w = 0, h = 0}, {id = "00000000-0000-0000-0000-000000000000", x = 1, y = 2, w = 1, h = 1}, {x = -1e300, y = 2}}
	for target in accepted {
		testing.expect_value(t, signal(&chambers, chamber.id, alice, Beckon{target}), Signal_Rejection.none)
	}

	testing.expect_value(t, len(bob_log.sent), len(accepted))

	unsubscribe(&chambers, bob_sub)
	unsubscribe(&chambers, alice_sub)
}
