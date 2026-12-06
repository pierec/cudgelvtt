package core

import "core:testing"
import "core:time"

idle_chamber :: proc(t: ^testing.T, double: ^Storage_Double, chambers: ^Chambers, id := "CHAMBER2") -> string {
	append(&double.created, Stored_Chamber{id = id})
	chamber, loaded := ensure_chamber_loaded(chambers, id)
	testing.expect(t, loaded)

	return chamber.id
}

pass_time :: proc(duration: time.Duration) {
	test_now = time.time_add(test_now, duration)
}

recorded :: proc(change: Residency_Change, chamber_id: string) -> bool {
	for record in residency_records {
		if record.change == change && record.chamber_id == chamber_id {
			return true
		}
	}

	return false
}

@(test)
a_loaded_chamber_is_reported :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	id := idle_chamber(t, &double, &chambers)

	testing.expect(t, recorded(.loaded, id))
}

@(test)
an_idle_chamber_unloads_after_the_idle_time :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	id := idle_chamber(t, &double, &chambers)

	pass_time(TEST_IDLE_UNLOAD - time.Second)
	sweep_chambers(&chambers)
	testing.expect(t, id in chambers.loaded)

	pass_time(time.Second)
	sweep_chambers(&chambers)
	testing.expect(t, id not_in chambers.loaded)
	testing.expect(t, recorded(.unloaded, id))
}

@(test)
a_chamber_with_subscribers_stays_loaded :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.residency.max_loaded_chambers = 0
	chamber := joined_chamber(t, &double, &chambers)
	subscribe(&chambers, chamber, Client{chamber.id, "client", "Alice"}, Event_Sink{}, context.temp_allocator)

	pass_time(10 * TEST_IDLE_UNLOAD)
	sweep_chambers(&chambers)

	testing.expect(t, chamber.id in chambers.loaded)
	testing.expect_value(t, chamber.departure, Departure.none)
}

@(test)
idleness_counts_from_the_last_subscriber_leaving :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber := joined_chamber(t, &double, &chambers)
	id := chamber.id
	_, subscriber, _ := subscribe(&chambers, chamber, Client{chamber.id, "client", "Alice"}, Event_Sink{}, context.temp_allocator)

	pass_time(2 * TEST_IDLE_UNLOAD)
	unsubscribe(&chambers, subscriber)
	pass_time(TEST_IDLE_UNLOAD / 2)
	sweep_chambers(&chambers)

	testing.expect(t, id in chambers.loaded)
}

@(test)
an_unload_waits_for_unwritten_ops :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	id := idle_chamber(t, &double, &chambers)
	double.unwritten = true
	flushes_before := double.flushes

	pass_time(TEST_IDLE_UNLOAD)
	sweep_chambers(&chambers)
	testing.expect(t, id in chambers.loaded)
	testing.expect(t, double.flushes > flushes_before)

	double.unwritten = false
	sweep_chambers(&chambers)
	testing.expect(t, id not_in chambers.loaded)
}

@(test)
a_request_during_the_drain_cancels_the_unload :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	id := idle_chamber(t, &double, &chambers)
	double.unwritten = true

	pass_time(TEST_IDLE_UNLOAD)
	sweep_chambers(&chambers)
	find_chamber(&chambers, id, context.temp_allocator)

	double.unwritten = false
	sweep_chambers(&chambers)
	testing.expect(t, id in chambers.loaded)
}

@(test)
the_least_recently_used_idle_chamber_is_evicted_over_the_chamber_limit :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.residency.max_loaded_chambers = 1
	first := idle_chamber(t, &double, &chambers, "FIRST222")
	pass_time(time.Second)
	second := idle_chamber(t, &double, &chambers, "SECOND22")

	sweep_chambers(&chambers)

	testing.expect(t, first not_in chambers.loaded)
	testing.expect(t, second in chambers.loaded)
	testing.expect(t, recorded(.evicted, first))
}

@(test)
the_byte_limit_evicts_idle_chambers :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.residency.max_loaded_bytes = 1
	chamber, client := op_chamber(t, &double, &chambers)
	id := chamber.id
	submit_op(&chambers, chamber, client, add_op("op-1", test_note(uid("a"))))

	sweep_chambers(&chambers)

	testing.expect(t, id not_in chambers.loaded)
	testing.expect(t, recorded(.evicted, id))
}

@(test)
estimated_bytes_follow_objects_and_remembered_ops :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)
	testing.expect_value(t, estimated_bytes(chamber), 0)

	submit_op(&chambers, chamber, client, add_op("op-1", test_note(uid("a"))))
	added := chamber.object_bytes
	testing.expect(t, added >= OBJECT_ALLOWANCE_BYTES)
	testing.expect(t, chamber.recent_ops.bytes >= REMEMBERED_OP_BASE_BYTES)

	submit_op(&chambers, chamber, client, Op{op_id = "op-2", type = .delete, id = uid("a")})
	testing.expect_value(t, chamber.object_bytes, 0)
}

@(test)
the_object_quota_rejects_another_add :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.quotas.objects_per_chamber = 1
	chamber, client := op_chamber(t, &double, &chambers)

	_, first := submit_op(&chambers, chamber, client, add_op("op-1", test_note(uid("a"))))
	_, second := submit_op(&chambers, chamber, client, add_op("op-2", test_note(uid("b"))))

	testing.expect_value(t, first, Op_Rejection.none)
	testing.expect_value(t, second, Op_Rejection.object_quota_exceeded)
	testing.expect_value(t, len(chamber.objects), 1)
}

@(test)
a_reload_reads_the_stored_record_its_writes_left :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	id := idle_chamber(t, &double, &chambers)

	pass_time(TEST_IDLE_UNLOAD)
	sweep_chambers(&chambers)
	testing.expect(t, id not_in chambers.loaded)

	double.created[0].seq = 7
	double.created[0].meta.name = "Renamed"
	chamber, loaded := ensure_chamber_loaded(&chambers, id)

	testing.expect(t, loaded)
	testing.expect_value(t, chamber.seq, i64(7))
	testing.expect_value(t, chamber.meta.name, "Renamed")
}

@(test)
a_chamber_with_unwritten_ops_never_leaves_memory :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.residency.max_loaded_chambers = 0
	id := idle_chamber(t, &double, &chambers)
	double.unwritten = true

	for _ in 0 ..< 5 {
		pass_time(TEST_IDLE_UNLOAD)
		sweep_chambers(&chambers)
	}

	testing.expect(t, id in chambers.loaded)
	testing.expect(t, !recorded(.evicted, id))
	testing.expect(t, !recorded(.unloaded, id))
	testing.expect_value(t, double.flushes, 1)
}

@(test)
residency_stats_count_the_loaded_chambers :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chambers.residency.max_loaded_chambers = 1
	testing.expect_value(t, residency_stats(&chambers), Residency_Stats{})

	idle_chamber(t, &double, &chambers, "FIRST222")
	pass_time(time.Second)
	idle_chamber(t, &double, &chambers, "SECOND22")
	testing.expect_value(t, residency_stats(&chambers).chambers_loaded, 2)

	sweep_chambers(&chambers)
	testing.expect_value(t, residency_stats(&chambers).chambers_loaded, 1)

	pass_time(TEST_IDLE_UNLOAD)
	sweep_chambers(&chambers)
	testing.expect_value(t, residency_stats(&chambers).chambers_loaded, 0)
}

@(test)
residency_stats_sum_the_loaded_bytes :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber, client, add_op("op-1", test_note(uid("a"))))

	testing.expect_value(t, residency_stats(&chambers).loaded_bytes, 0)

	held, ok := hold_chamber(&chambers, chamber.id)
	testing.expect(t, ok)
	release_chamber(&chambers, held)

	testing.expect_value(t, residency_stats(&chambers).loaded_bytes, estimated_bytes(chamber))
	testing.expect(t, estimated_bytes(chamber) > 0)
}
