package core

import "core:sync"
import "core:testing"

@(test)
a_wanted_chamber_hands_over_its_full_state :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	chamber, client := op_chamber(t, &double, &chambers)

	submit_op(&chambers, chamber.id, client, add_op("op-1", test_note(uid("a"))))
	submit_op(&chambers, chamber.id, client, Op{op_id = "op-2", type = .meta, meta = Meta_Patch{name = "Renamed"}})

	double.wanted = []string{chamber.id}
	hand_over_full_states(&chambers)

	testing.expect_value(t, len(double.handed), 1)
	state := double.handed[0]
	testing.expect_value(t, state.chamber_id, chamber.id)
	testing.expect_value(t, state.seq, i64(2))
	testing.expect_value(t, state.meta.name, "Renamed")
	testing.expect_value(t, len(state.objects), 1)
	testing.expect_value(t, state.objects[0].id, uid("a"))
	testing.expect_value(t, len(state.recent_ops), 2)

	for id in state.recent_ops {
		testing.expect_value(t, id.client_id, client.client_id)
		testing.expect(t, id.op_id == "op-1" && id.seq == 1 || id.op_id == "op-2" && id.seq == 2)
	}

	testing.expect_value(t, sync.atomic_load(&chamber.pins), 0)
}

@(test)
a_chamber_storage_wants_but_memory_lacks_is_skipped :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	double.wanted = []string{"ABSENT22"}
	hand_over_full_states(&chambers)

	testing.expect_value(t, len(double.handed), 0)
	testing.expect_value(t, double.loads, 0)
}

@(test)
the_hand_over_neither_touches_a_chamber_nor_cancels_its_departure :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)
	id := idle_chamber(t, &double, &chambers)
	chamber := chambers.loaded[id]
	double.unwritten = true

	pass_time(TEST_IDLE_UNLOAD)
	sweep_chambers(&chambers)
	testing.expect_value(t, chamber.departure, Departure.unloading)
	last_used := chamber.last_used

	double.wanted = []string{id}
	pass_time(TEST_IDLE_UNLOAD)
	sweep_chambers(&chambers)

	testing.expect_value(t, len(double.handed), 1)
	testing.expect_value(t, chamber.departure, Departure.unloading)
	testing.expect_value(t, chamber.last_used, last_used)

	double.wanted = nil
	double.unwritten = false
	sweep_chambers(&chambers)
	testing.expect(t, id not_in chambers.loaded)
}
