package store

import "base:runtime"
import "core:fmt"
import "core:log"
import "core:os"
import "core:strings"
import "core:sync"
import "core:testing"
import "core:time"

import "../core"

REFUSED_TABLES :: [?]string{"meta", "ops", "objects", "recent_ops"}
REFUSED_WRITES :: [?]string{"INSERT", "UPDATE"}

// Every write to the chamber's tables aborts with a constraint error, which retrying cannot fix.
refuse_writes :: proc(t: ^testing.T, db_path: cstring, location := #caller_location) {
	for table in REFUSED_TABLES {
		for write in REFUSED_WRITES {
			trigger := "CREATE TRIGGER refuse_%s_%s BEFORE %s ON %s BEGIN SELECT RAISE(ABORT, 'refused'); END"
			expect_raw_exec(t, db_path, fmt.ctprintf(trigger, write, table, write, table), location)
		}
	}
}

accept_writes :: proc(t: ^testing.T, db_path: cstring, location := #caller_location) {
	for table in REFUSED_TABLES {
		for write in REFUSED_WRITES {
			expect_raw_exec(t, db_path, fmt.ctprintf("DROP TRIGGER refuse_%s_%s", write, table), location)
		}
	}
}

// Op 1 is refused, so the chamber falls behind storage.
fall_behind :: proc(t: ^testing.T, store: ^Store, location := #caller_location) {
	testing.expect_value(t, commit_chamber_ops(store, "AAAAAAAA", applied_in_order(1)), Chamber_Commit_Outcome.lost, loc = location)
	testing.expect(t, has_unwritten_ops(store, "AAAAAAAA"), loc = location)
}

note_at :: proc(id: string, x: f64) -> core.Object {
	return core.Object{id = id, kind = .note, x = x, y = 2, w = 30, h = 40, z = 1, props = core.Note_Props{"t", "red", 12, true}}
}

// The op at `seq` moves note "a" to x = seq.
queue_moved_note :: proc(pending: ^Pending, seq: i64) {
	applied := core.Op_Applied{seq, "client", core.Op{op_id = fmt.tprintf("op-%d", seq), type = .update}, nil}
	change := core.Projection_Change{upserted = {note_at("a", f64(seq))}}

	append(&pending.ops, pending_op_record("AAAAAAAA", applied, change, time.now(), runtime.heap_allocator()))
}

full_state_at :: proc(seq: i64, objects: []core.Object, recent_ops: []core.Applied_Op_Id = nil) -> core.Full_State {
	return core.Full_State{chamber_id = "AAAAAAAA", meta = core.Chamber_Meta{name = "Recovered"}, seq = seq, objects = objects, recent_ops = recent_ops}
}

pending_full_state :: proc(pending: ^Pending, seq: i64, objects: []core.Object, recent_ops: []core.Applied_Op_Id = nil) {
	append(&pending.states, pending_state_record(full_state_at(seq, objects, recent_ops), runtime.heap_allocator()))
}

loaded_objects :: proc(store: ^Store) -> []core.Object {
	port := storage_port(store)
	objects, _ := port.load_objects(port.user_data, "AAAAAAAA", context.temp_allocator)

	return objects
}

wanted_ids :: proc(store: ^Store) -> string {
	return strings.join(wanted_full_states(store, context.temp_allocator), ",", context.temp_allocator)
}

@(test)
a_chamber_behind_storage_holds_its_ops_until_its_full_state_is_in_the_batch :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "hold-back")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	refuse_writes(t, db_path)
	fall_behind(t, &store)
	accept_writes(t, db_path)

	pending := pending_in(context.temp_allocator)
	defer release_queued(&pending)
	queue_moved_note(&pending, 2)

	testing.expect_value(t, writer_pass(&pending, commit_chamber_ops, &store), 0)
	testing.expect_value(t, len(pending.ops), 1)
	testing.expect_value(t, loaded_seq(&store, "AAAAAAAA"), 0)
	testing.expect_value(t, len(loaded_objects(&store)), 0)
	testing.expect(t, has_unwritten_ops(&store, "AAAAAAAA"))

	pending_full_state(&pending, 2, {note_at("a", 2)})

	testing.expect_value(t, writer_pass(&pending, commit_chamber_ops, &store), 0)
	testing.expect_value(t, len(pending.ops), 0)
	testing.expect_value(t, len(pending.states), 0)
	testing.expect_value(t, loaded_seq(&store, "AAAAAAAA"), 2)
	testing.expect(t, !has_unwritten_ops(&store, "AAAAAAAA"))
}

@(test)
a_full_state_puts_the_ops_past_its_seq_on_top_whatever_their_queue_position :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "state-order")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	refuse_writes(t, db_path)
	fall_behind(t, &store)
	accept_writes(t, db_path)

	pending := pending_in(context.temp_allocator)
	defer release_queued(&pending)
	queue_moved_note(&pending, 2)
	queue_moved_note(&pending, 3)

	applied_at := time.now()
	remembered := []core.Applied_Op_Id{{"client", "op-1", 1, applied_at}, {"client", "op-2", 2, applied_at}}
	pending_full_state(&pending, 2, {note_at("a", 2)}, remembered)

	testing.expect_value(t, writer_pass(&pending, commit_chamber_ops, &store), 0)

	objects := loaded_objects(&store)
	testing.expect_value(t, len(objects), 1)
	testing.expect_value(t, objects[0].x, 3)
	testing.expect_value(t, loaded_seq(&store, "AAAAAAAA"), 3)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops"), 2)
	testing.expect_value(t, queried_int(t, db_path, "SELECT MIN(seq) FROM ops"), 2)

	applied, _ := loaded_applied_ops(&store, time.time_add(applied_at, -time.Minute))
	testing.expect_value(t, len(applied), 3)
	for id, index in applied {
		testing.expect_value(t, id.op_id, fmt.tprintf("op-%d", index + 1))
		testing.expect_value(t, id.seq, i64(index + 1))
	}
}

@(test)
a_chamber_batch_reaches_storage_in_seq_order :: proc(t: ^testing.T) {
	pending := pending_in(context.temp_allocator)
	defer release_queued(&pending)

	queue_op(&pending, "AAAAAAAA", 3)
	queue_op(&pending, "AAAAAAAA", 2)
	pending_full_state(&pending, 1, nil)

	double: Commit_Double
	double.written = make([dynamic]i64, context.temp_allocator)

	writer_pass(&pending, double_commit, &double)

	testing.expect_value(t, len(double.written), 2)
	testing.expect_value(t, double.written[0], i64(2))
	testing.expect_value(t, double.written[1], i64(3))
	testing.expect_value(t, double.written_state, i64(1))
}

@(test)
a_written_full_state_replaces_the_stored_projection_and_the_op_log_keeps_its_gap :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "state-write")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", object_change_at(1, {upserted = {note_at("a", 1)}})), Chamber_Commit_Outcome.settled)

	refuse_writes(t, db_path)
	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_in_order(2)), Chamber_Commit_Outcome.lost)
	accept_writes(t, db_path)

	applied_at := time.now()
	state := full_state_at(2, {note_at("b", 5)}, {{"client", "op-2", 2, applied_at}})
	state.meta.skull = true
	pending := pending_state_record(state, context.temp_allocator)

	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	outcome := commit_chamber_ops(&store, "AAAAAAAA", nil, &pending)

	context.logger = runner_logger
	testing.expect_value(t, outcome, Chamber_Commit_Outcome.settled)
	expect_logged_line(t, logged, "info event=chamber_state_written id=AAAAAAAA seq=2")

	chamber, _ := loaded_chamber(&store, "AAAAAAAA")
	testing.expect_value(t, chamber.seq, 2)
	testing.expect_value(t, chamber.meta.name, "Recovered")
	testing.expect(t, chamber.meta.skull)

	objects := loaded_objects(&store)
	testing.expect_value(t, len(objects), 1)
	testing.expect_value(t, objects[0].id, "b")

	applied, _ := loaded_applied_ops(&store, time.time_add(applied_at, -time.Minute))
	testing.expect_value(t, len(applied), 1)
	testing.expect_value(t, applied[0].op_id, "op-2")
	testing.expect_value(t, applied[0].seq, 2)

	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops"), 1)
	testing.expect_value(t, op_log_total(t, db_path), queried_int(t, db_path, "SELECT SUM(size) FROM ops"))
	testing.expect_value(t, op_log_total_seq(t, db_path), 2)
	testing.expect(t, !has_unwritten_ops(&store, "AAAAAAAA"))
}

@(test)
a_refused_full_state_drops_the_ops_written_with_it :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "state-refused")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	refuse_writes(t, db_path)
	fall_behind(t, &store)

	pending := pending_in(context.temp_allocator)
	defer release_queued(&pending)
	queue_moved_note(&pending, 2)
	pending_full_state(&pending, 2, {note_at("a", 2)})

	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	lost := writer_pass(&pending, commit_chamber_ops, &store)

	context.logger = runner_logger
	testing.expect_value(t, lost, 1)
	expect_logged_line(t, logged, "warn event=chamber_state_write_failed id=AAAAAAAA count=1 reason=refused transient=false")
	expect_logged_line(t, logged, "error event=chamber_ops_lost id=AAAAAAAA count=1")
	testing.expect_value(t, len(pending.ops), 0)
	testing.expect_value(t, len(pending.states), 0)
	testing.expect(t, has_unwritten_ops(&store, "AAAAAAAA"))
	testing.expect_value(t, wanted_ids(&store), "")
}

@(test)
a_refused_full_state_alone_reports_no_op_lost :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "state-alone-refused")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	refuse_writes(t, db_path)
	fall_behind(t, &store)

	pending := pending_in(context.temp_allocator)
	defer release_queued(&pending)
	pending_full_state(&pending, 1, nil)

	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	lost := writer_pass(&pending, commit_chamber_ops, &store)

	context.logger = runner_logger
	testing.expect_value(t, lost, 0)
	testing.expect_value(t, len(logged.lines), 1)
	expect_logged_line(t, logged, "warn event=chamber_state_write_failed id=AAAAAAAA count=0 reason=refused transient=false")
}

// Hands a full state over, as the core would, and has the writer take it.
handed_over_full_state :: proc(t: ^testing.T, store: ^Store, location := #caller_location) -> Pending {
	hand_full_state(store, full_state_at(1, nil))
	testing.expect_value(t, wanted_ids(store), "", loc = location)
	testing.expect_value(t, len(store.writer.states), 1, loc = location)

	pending := pending_in(context.temp_allocator)
	append(&pending.states, pop(&store.writer.states))

	return pending
}

// Hands a full state over and has the writer try it against a refusing database.
refused_full_state :: proc(t: ^testing.T, store: ^Store, location := #caller_location) {
	pending := handed_over_full_state(t, store, location)
	defer release_queued(&pending)

	writer_pass(&pending, commit_chamber_ops, store)
	testing.expect_value(t, len(pending.states), 0, loc = location)
}

// What makes storage want a full state again: an op appended, a flush requested, the server stopping.
append_an_op :: proc(store: ^Store) {
	applied := core.Op_Applied{seq = 2, client_id = "client", op = core.Op{op_id = "op-2", type = .meta}}
	append_op(store, "AAAAAAAA", applied, time.now(), core.Projection_Change{})
}

flush_the_writer :: proc(store: ^Store) {
	request_flush(store)
}

want_at_the_stop :: proc(store: ^Store) {
	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	want_full_states_again(&store.writer)
}

@(test)
a_refused_full_state_is_wanted_again_only_for_an_op_a_flush_or_the_stop :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "state-retry")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	refuse_writes(t, db_path)
	fall_behind(t, &store)
	testing.expect_value(t, wanted_ids(&store), "AAAAAAAA")

	wanting_again := [?]proc(store: ^Store){append_an_op, flush_the_writer, want_at_the_stop}

	for want_again in wanting_again {
		refused_full_state(t, &store)
		testing.expect_value(t, wanted_ids(&store), "")
		testing.expect(t, has_unwritten_ops(&store, "AAAAAAAA"))

		want_again(&store)
		testing.expect_value(t, wanted_ids(&store), "AAAAAAAA")
	}
}

@(test)
a_reason_to_want_a_full_state_that_comes_while_one_is_handed_over_counts_once_it_is_refused :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "state-want-in-flight")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	refuse_writes(t, db_path)
	fall_behind(t, &store)

	wanting_again := [?]proc(store: ^Store){append_an_op, flush_the_writer, want_at_the_stop}

	for want_again in wanting_again {
		pending := handed_over_full_state(t, &store)
		defer release_queued(&pending)

		want_again(&store)
		testing.expect_value(t, wanted_ids(&store), "")

		writer_pass(&pending, commit_chamber_ops, &store)
		testing.expect_value(t, wanted_ids(&store), "AAAAAAAA")
	}

	refused_full_state(t, &store)
	testing.expect_value(t, wanted_ids(&store), "")
}

behind_need :: proc(store: ^Store) -> (need: Full_State_Need, behind: bool) {
	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	for entry in store.writer.behind {
		if entry.chamber_id == "AAAAAAAA" {
			return entry.need, true
		}
	}

	return {}, false
}

expect_behind_need :: proc(t: ^testing.T, store: ^Store, expected: Full_State_Need, location := #caller_location) {
	deadline := time.time_add(time.now(), 5 * time.Second)

	for {
		need, behind := behind_need(store)
		if behind && need == expected || time.diff(time.now(), deadline) <= 0 {
			testing.expect(t, behind, loc = location)
			testing.expect_value(t, need, expected, loc = location)
			return
		}

		time.sleep(5 * time.Millisecond)
	}
}

@(test)
the_stop_hands_a_refused_full_state_over_before_the_writers_last_take :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "state-stop")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")

	// The writer's thread reports the dropped op at error, which would fail the test on the runner's logger.
	runner_logger := context.logger
	context.logger = log.nil_logger()
	writer_start(&store, 0.01, 100000)
	context.logger = runner_logger
	port := storage_port(&store)

	refuse_writes(t, db_path)
	applied := core.Op_Applied{seq = 1, client_id = "client", op = core.Op{op_id = "op-1", type = .add}}
	port.append_op(port.user_data, "AAAAAAAA", applied, time.now(), core.Projection_Change{upserted = {note_at("a", 1)}})
	expect_behind_need(t, &store, .wanted)

	port.hand_full_state(port.user_data, full_state_at(1, {note_at("a", 1)}))
	expect_behind_need(t, &store, .refused)
	accept_writes(t, db_path)

	writer_hold_last_take(&store)
	testing.expect_value(t, wanted_ids(&store), "AAAAAAAA")

	applied = core.Op_Applied{seq = 2, client_id = "client", op = core.Op{op_id = "op-2", type = .update}}
	port.append_op(port.user_data, "AAAAAAAA", applied, time.now(), core.Projection_Change{upserted = {note_at("a", 2)}})
	port.hand_full_state(port.user_data, full_state_at(2, {note_at("a", 2)}))

	time.sleep(50 * time.Millisecond)
	testing.expect_value(t, loaded_seq(&store, "AAAAAAAA"), 0)

	testing.expect_value(t, writer_stop(&store), 0)
	testing.expect_value(t, loaded_seq(&store, "AAAAAAAA"), 2)

	objects := loaded_objects(&store)
	testing.expect_value(t, len(objects), 1)
	testing.expect_value(t, objects[0].x, 2)
}

@(test)
storage_keeps_at_most_one_full_state_per_chamber :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "state-once")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	created_chamber_db(t, &store, "BBBBBBBB")
	refuse_writes(t, db_path)
	fall_behind(t, &store)

	hand_full_state(&store, full_state_at(1, nil))
	hand_full_state(&store, full_state_at(1, nil))
	other := full_state_at(0, nil)
	other.chamber_id = "BBBBBBBB"
	hand_full_state(&store, other)

	testing.expect_value(t, len(store.writer.states), 1)
	testing.expect_value(t, store.writer.states[0].chamber_id, "AAAAAAAA")
	testing.expect_value(t, wanted_ids(&store), "")

	request_flush(&store)
	testing.expect_value(t, wanted_ids(&store), "")
}

@(test)
a_removed_chamber_drops_its_full_state_and_waits_for_nothing :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "state-removed")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	created_chamber_db(t, &store, "BBBBBBBB")
	refuse_writes(t, db_path)
	fall_behind(t, &store)
	testing.expect(t, os.remove_all(fmt.tprintf("%s/AAAAAAAA", store.chambers_path)) == nil)

	pending := pending_in(context.temp_allocator)
	defer release_queued(&pending)
	pending_full_state(&pending, 1, nil)

	testing.expect_value(t, writer_pass(&pending, commit_chamber_ops, &store), 0)
	testing.expect_value(t, len(pending.states), 0)
	testing.expect(t, !has_unwritten_ops(&store, "AAAAAAAA"))
	testing.expect_value(t, wanted_ids(&store), "")
}

@(test)
a_full_state_unwritten_at_the_stop_loses_no_op :: proc(t: ^testing.T) {
	pending := pending_in(context.allocator)
	defer release_queued(&pending)
	pending_full_state(&pending, 1, nil)

	double := Commit_Double{failing = "AAAAAAAA"}
	double.written = make([dynamic]i64)
	defer delete(double.written)

	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	written, lost := counted_stop(&pending, double_commit, &double, 1, 0)

	context.logger = runner_logger
	testing.expect_value(t, written, 0)
	testing.expect_value(t, lost, 0)
	testing.expect_value(t, double.attempts, 1)
	testing.expect_value(t, len(logged.lines), 0)
}
