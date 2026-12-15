package core

import "core:testing"

@(private = "file")
TEST_EVENT_CAP :: 1000

// `bytes` is the size each rendering reports, which a test sets to put an op's event over the cap.
@(private = "file")
Rendering_Log :: struct {
	renders:  int,
	releases: int,
	bytes:    int,
}

// What one sink received, and how many renderings had been released by then.
@(private = "file")
Delivery :: struct {
	rendered:        rawptr,
	releases_before: int,
}

// Each test runs on its own thread, and a renderer has no user data of its own.
@(private = "file", thread_local)
rendering_log: Rendering_Log

@(private = "file")
install_counting_renderer :: proc(chambers: ^Chambers) {
	rendering_log = {}

	install_event_renderer(chambers, Event_Renderer {
		render = proc(_: Chamber_Event) -> (rawptr, int) {
			rendering_log.renders += 1
			return &rendering_log, rendering_log.bytes
		},
		release = proc(rendered: rawptr) {
			(^Rendering_Log)(rendered).releases += 1
		},
		max_op_event_bytes = TEST_EVENT_CAP,
	})
}

@(private = "file")
record_delivery :: proc(user_data: rawptr, _: Chamber_Event, rendered: rawptr) {
	append((^[dynamic]Delivery)(user_data), Delivery{rendered, rendering_log.releases})
}

@(test)
an_op_event_is_rendered_once_for_every_subscriber :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.subscribers_per_chamber = 3
	install_counting_renderer(&chambers)
	chamber := joined_chamber(t, &double, &chambers)

	deliveries := make([dynamic]Delivery, context.temp_allocator)
	sink := Event_Sink{user_data = &deliveries, deliver = record_delivery}
	alice := Client{chamber.id, "client-a", "Alice"}
	_, alice_sub, _ := subscribe(&chambers, chamber.id, alice, sink, context.temp_allocator)
	_, bob_sub, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "client-b", "Bob"}, sink, context.temp_allocator)
	_, carol_sub, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "client-c", "Carol"}, sink, context.temp_allocator)

	rendering_log = {}
	clear(&deliveries)
	_, _, rejection := submit_op(&chambers, chamber.id, alice, Op{op_id = "op-1", type = .meta, meta = Meta_Patch{name = "Hall"}})

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, rendering_log.renders, 1)
	testing.expect_value(t, rendering_log.releases, 1)
	testing.expect_value(t, len(deliveries), 3)
	for delivery in deliveries {
		testing.expect_value(t, delivery.rendered, rawptr(&rendering_log))
		testing.expect_value(t, delivery.releases_before, 0)
	}

	unsubscribe(&chambers, carol_sub)
	unsubscribe(&chambers, bob_sub)
	unsubscribe(&chambers, alice_sub)
}

@(test)
an_op_event_is_rendered_with_no_one_subscribed :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	install_counting_renderer(&chambers)
	chamber, client := op_chamber(t, &double, &chambers)

	_, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("scrap"))))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, rendering_log.renders, 1)
	testing.expect_value(t, rendering_log.releases, 1)
}

@(test)
a_delete_whose_event_is_too_large_changes_nothing :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	install_counting_renderer(&chambers)
	chamber := joined_chamber(t, &double, &chambers)

	deliveries := make([dynamic]Delivery, context.temp_allocator)
	alice := Client{chamber.id, "client-a", "Alice"}
	_, alice_sub, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{user_data = &deliveries, deliver = record_delivery}, context.temp_allocator)

	submit_op(&chambers, chamber.id, alice, add_op("op-1", test_room(uid("hall"), 100, 100)))
	submit_op(&chambers, chamber.id, alice, add_op("op-2", parented_note(uid("scrap"), uid("hall"), 5, 6)))
	submit_op(&chambers, chamber.id, alice, add_op("op-3", test_line(uid("rope"), 10, 20, Free_End{0, 0}, Attached_End{uid("scrap")})))

	seq_before, bytes_before, appended_before := chamber.seq, chamber.object_bytes, len(double.appended)
	clear(&deliveries)
	rendering_log.bytes = TEST_EVENT_CAP + 1
	seq, _, rejection := submit_op(&chambers, chamber.id, alice, Op{op_id = "op-4", type = .delete, id = uid("hall")})

	testing.expect_value(t, rejection, Op_Rejection.event_too_large)
	testing.expect(t, seq == nil)
	testing.expect_value(t, chamber.seq, seq_before)
	testing.expect_value(t, chamber.object_bytes, bytes_before)
	testing.expect_value(t, len(double.appended), appended_before)
	testing.expect_value(t, len(deliveries), 0)
	testing.expect_value(t, rendering_log.releases, rendering_log.renders)

	testing.expect(t, uid("hall") in chamber.objects)
	testing.expect_value(t, chamber.objects[uid("scrap")].parent, uid("hall"))
	testing.expect_value(t, chamber.objects[uid("rope")].props.(Line_Props).points[1].(Attached_End).object, uid("scrap"))
	expect_indexes_follow_objects(t, chamber)

	unsubscribe(&chambers, alice_sub)
}

@(test)
a_batch_whose_event_is_too_large_changes_nothing :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	install_counting_renderer(&chambers)
	chamber, client := op_chamber(t, &double, &chambers)

	rendering_log.bytes = TEST_EVENT_CAP + 1
	_, _, rejection := submit_op(&chambers, chamber.id, client, batch_op("op-1", add_op("", test_note(uid("a"))), add_op("", test_note(uid("b")))))

	testing.expect_value(t, rejection, Op_Rejection.event_too_large)
	testing.expect_value(t, len(chamber.objects), 0)
	testing.expect_value(t, chamber.object_bytes, 0)
	testing.expect_value(t, chamber.seq, i64(0))
	testing.expect_value(t, len(double.appended), 0)
}

@(test)
a_meta_op_whose_event_is_too_large_keeps_the_meta :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	install_counting_renderer(&chambers)
	chamber, client := op_chamber(t, &double, &chambers)
	name_before := chamber.meta.name

	rendering_log.bytes = TEST_EVENT_CAP + 1
	_, _, rejection := submit_op(&chambers, chamber.id, client, Op{op_id = "op-1", type = .meta, meta = Meta_Patch{name = "Hall", skull = true}})

	testing.expect_value(t, rejection, Op_Rejection.event_too_large)
	testing.expect_value(t, chamber.meta.name, name_before)
	testing.expect_value(t, chamber.meta.skull, false)
	testing.expect_value(t, len(double.appended), 0)
}

@(test)
a_revert_whose_event_is_over_the_cap_applies :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	install_counting_renderer(&chambers)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("scrap"))))
	deleted, _, _ := submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .delete, id = uid("scrap")})

	rendering_log.bytes = TEST_EVENT_CAP + 1
	seq, _, rejection := submit_op(&chambers, chamber.id, client, Op{op_id = "op-3", type = .revert, reverted_seq = deleted.?})

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(3))
	testing.expect(t, uid("scrap") in chamber.objects)
	testing.expect_value(t, rendering_log.releases, rendering_log.renders)
}

@(test)
an_op_whose_event_is_at_the_cap_applies :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	install_counting_renderer(&chambers)
	chamber, client := op_chamber(t, &double, &chambers)

	rendering_log.bytes = TEST_EVENT_CAP
	seq, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("scrap"))))

	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(1))
	testing.expect(t, uid("scrap") in chamber.objects)
}

@(test)
a_refused_op_can_be_sent_again :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	install_counting_renderer(&chambers)
	chamber, client := op_chamber(t, &double, &chambers)

	rendering_log.bytes = TEST_EVENT_CAP + 1
	_, _, refused := submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("scrap"))))

	rendering_log.bytes = 0
	seq, _, rejection := submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("scrap"))))

	testing.expect_value(t, refused, Op_Rejection.event_too_large)
	testing.expect_value(t, rejection, Op_Rejection.none)
	testing.expect_value(t, seq.?, i64(1))
}

@(test)
a_beckon_is_rendered_once_for_the_members_it_reaches :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.subscribers_per_chamber = 3
	install_counting_renderer(&chambers)
	chamber := joined_chamber(t, &double, &chambers)

	deliveries := make([dynamic]Delivery, context.temp_allocator)
	sink := Event_Sink{user_data = &deliveries, deliver = record_delivery}
	alice := Client{chamber.id, "client-a", "Alice"}
	_, alice_sub, _ := subscribe(&chambers, chamber.id, alice, sink, context.temp_allocator)
	_, bob_sub, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "client-b", "Bob"}, sink, context.temp_allocator)
	_, carol_sub, _ := subscribe(&chambers, chamber.id, Client{chamber.id, "client-c", "Carol"}, sink, context.temp_allocator)

	rendering_log = {}
	clear(&deliveries)
	rejection := signal(&chambers, chamber.id, alice, Beckon{Beckon_Target{x = 40, y = 30}})

	testing.expect_value(t, rejection, Signal_Rejection.none)
	testing.expect_value(t, rendering_log.renders, 1)
	testing.expect_value(t, rendering_log.releases, 1)
	testing.expect_value(t, len(deliveries), 2)
	for delivery in deliveries {
		testing.expect_value(t, delivery.releases_before, 0)
	}

	unsubscribe(&chambers, carol_sub)
	unsubscribe(&chambers, bob_sub)
	unsubscribe(&chambers, alice_sub)
}

@(test)
an_event_that_reaches_no_one_is_not_rendered :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	install_counting_renderer(&chambers)
	chamber := joined_chamber(t, &double, &chambers)

	deliveries := make([dynamic]Delivery, context.temp_allocator)
	alice := Client{chamber.id, "client-a", "Alice"}
	_, alice_sub, _ := subscribe(&chambers, chamber.id, alice, Event_Sink{user_data = &deliveries, deliver = record_delivery}, context.temp_allocator)

	rejection := signal(&chambers, chamber.id, alice, Beckon{Beckon_Target{x = 40, y = 30}})

	testing.expect_value(t, rejection, Signal_Rejection.none)
	testing.expect_value(t, rendering_log.renders, 0)
	testing.expect_value(t, rendering_log.releases, 0)
	testing.expect_value(t, len(deliveries), 0)

	unsubscribe(&chambers, alice_sub)
}
