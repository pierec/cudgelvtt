package store

import "base:runtime"
import "core:c"
import "core:fmt"
import "core:log"
import "core:os"
import "core:path/filepath"
import "core:slice"
import "core:strings"
import "core:sync"
import "core:testing"
import "core:thread"
import "core:time"

import "../core"
import "../logfmt"

scratch_store :: proc(t: ^testing.T, label: string) -> (store: Store, root: string) {
	root = fmt.tprintf("%s/cudgelvtt-store-test-%s-%d", os.temp_directory(context.temp_allocator) or_else "/tmp", label, time.now()._nsec)
	testing.expect(t, os.make_directory_all(root) == nil)

	store_init(&store, root, context.temp_allocator)

	return store, root
}

stored_chamber :: proc(id: string) -> core.Stored_Chamber {
	return core.Stored_Chamber {
		id = id,
		meta = core.Chamber_Meta{name = "The Sunken Vault"},
		obol_hash = core.Obol_Hash{0 = 1},
		salt = core.Obol_Salt{0 = 2},
	}
}

@(test)
a_created_chamber_owns_a_directory_with_its_database :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "created")
	defer os.remove_all(root)

	port := storage_port(&store)

	testing.expect_value(t, port.create_chamber(port.user_data, stored_chamber("ABCDEFGH")), core.Chamber_Creation.created)

	db_path, _ := filepath.join({store.chambers_path, "ABCDEFGH", CHAMBER_DB_FILE}, context.temp_allocator)
	testing.expect(t, os.exists(db_path))

	count, ok := port.count_chambers(port.user_data)
	testing.expect(t, ok)
	testing.expect_value(t, count, 1)
}

@(test)
a_taken_id_is_reported :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "taken")
	defer os.remove_all(root)

	port := storage_port(&store)

	port.create_chamber(port.user_data, stored_chamber("ABCDEFGH"))

	testing.expect_value(t, port.create_chamber(port.user_data, stored_chamber("ABCDEFGH")), core.Chamber_Creation.id_taken)
}

@(test)
unfinished_creations_are_not_counted :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "unfinished")
	defer os.remove_all(root)

	staging := fmt.tprintf("%s/%sABCDEFGH", store.chambers_path, STAGING_PREFIX)
	testing.expect(t, os.make_directory_all(staging) == nil)

	port := storage_port(&store)
	count, ok := port.count_chambers(port.user_data)

	testing.expect(t, ok)
	testing.expect_value(t, count, 0)
}

@(test)
a_created_chamber_loads_back :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "loaded")
	defer os.remove_all(root)

	port := storage_port(&store)
	stored := stored_chamber("ABCDEFGH")

	port.create_chamber(port.user_data, stored)

	loaded, outcome := port.load_chamber(port.user_data, "ABCDEFGH", context.temp_allocator)

	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, loaded.id, stored.id)
	testing.expect_value(t, loaded.meta.name, stored.meta.name)
	testing.expect_value(t, loaded.obol_hash, stored.obol_hash)
	testing.expect_value(t, loaded.salt, stored.salt)
}

@(test)
a_chamber_with_a_stored_grid_period_loads :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "grid-period-legacy")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	expect_raw_exec(t, db_path, "INSERT INTO meta (key, value) VALUES ('grid_period', 25.0)")

	legacy, outcome := loaded_chamber(&store, "AAAAAAAA")
	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, legacy.meta.name, "The Sunken Vault")
}

@(test)
a_created_chamber_persists_the_skull :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "skull-created")
	defer os.remove_all(root)

	port := storage_port(&store)
	stored := stored_chamber("ABCDEFGH")
	stored.meta.skull = true
	port.create_chamber(port.user_data, stored)

	loaded, outcome := port.load_chamber(port.user_data, "ABCDEFGH", context.temp_allocator)
	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, loaded.meta.skull, true)
}

@(test)
the_upgrade_gives_a_chamber_without_a_skull_key_one :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "skull-legacy")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	obliterate_to_model_version_9(t, db_path)

	// Before the sweep the runtime gate refuses the older stamp outright.
	_, refused := loaded_chamber(&store, "AAAAAAAA")
	testing.expect_value(t, refused, core.Chamber_Load.failed)

	testing.expect(t, upgrade_chambers(&store))

	legacy, outcome := loaded_chamber(&store, "AAAAAAAA")
	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, legacy.meta.skull, false)

	applied := core.Op_Applied{2, "client", core.Op{op_id = "op", type = .meta, meta = core.Meta_Patch{skull = true}}, nil}
	batch := make([]Pending_Op, 1, context.temp_allocator)
	batch[0] = pending_op_record("AAAAAAAA", applied, core.Projection_Change{
		meta = core.Chamber_Meta{name = "The Sunken Vault", skull = true},
	}, {}, context.temp_allocator)
	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", batch), Chamber_Commit_Outcome.settled)

	reloaded, reloaded_outcome := loaded_chamber(&store, "AAAAAAAA")
	testing.expect_value(t, reloaded_outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, reloaded.meta.skull, true)
}

meta_change_at :: proc(seq: i64, meta: core.Chamber_Meta) -> []Pending_Op {
	batch := make([]Pending_Op, 1, context.temp_allocator)
	applied := core.Op_Applied{seq, "client", core.Op{op_id = "op", type = .meta, meta = core.Meta_Patch{}}, nil}
	batch[0] = pending_op_record("AAAAAAAA", applied, core.Projection_Change{meta = meta}, {}, context.temp_allocator)

	return batch
}

@(test)
a_created_chamber_has_no_scales :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "scales-created")
	defer os.remove_all(root)

	created_chamber_db(t, &store, "AAAAAAAA")

	loaded, outcome := loaded_chamber(&store, "AAAAAAAA")
	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, loaded.meta.square_scale, nil)
	testing.expect_value(t, loaded.meta.hex_scale, nil)
}

@(test)
a_meta_write_stores_and_clears_the_scales :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "scales-written")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	created_chamber_db(t, &store, "AAAAAAAA")

	scaled := core.Chamber_Meta{name = "The Sunken Vault", square_scale = core.Scale{0.125, "ft"}, hex_scale = core.Scale{6, "mi"}}
	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", meta_change_at(1, scaled)), Chamber_Commit_Outcome.settled)

	loaded, _ := loaded_chamber(&store, "AAAAAAAA")
	testing.expect_value(t, loaded.meta, scaled)

	cleared := core.Chamber_Meta{name = "The Sunken Vault", hex_scale = core.Scale{6, "mi"}}
	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", meta_change_at(2, cleared)), Chamber_Commit_Outcome.settled)

	reloaded, _ := loaded_chamber(&store, "AAAAAAAA")
	testing.expect_value(t, reloaded.meta, cleared)
}

@(test)
a_chamber_stored_before_scales_loads_without_them_after_the_upgrade :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "scales-legacy")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	expect_raw_exec(t, db_path, "UPDATE meta SET value = 1 WHERE key = 'skull'")
	expect_raw_exec(t, db_path, "DELETE FROM meta WHERE key IN ('square_scale', 'hex_scale')")
	expect_raw_exec(t, db_path, "PRAGMA user_version = 10")

	testing.expect(t, upgrade_chambers(&store))

	legacy, outcome := loaded_chamber(&store, "AAAAAAAA")
	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, legacy.meta, core.Chamber_Meta{name = "The Sunken Vault", skull = true})

	scaled := core.Chamber_Meta{name = "The Sunken Vault", skull = true, square_scale = core.Scale{5, "ft"}}
	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", meta_change_at(1, scaled)), Chamber_Commit_Outcome.settled)

	reloaded, _ := loaded_chamber(&store, "AAAAAAAA")
	testing.expect_value(t, reloaded.meta, scaled)
}

@(test)
a_stored_meta_payload_lists_a_cleared_scale_as_null :: proc(t: ^testing.T) {
	cleared: Maybe(core.Scale)
	patch := core.Meta_Patch{square_scale = cleared, hex_scale = Maybe(core.Scale)(core.Scale{6, "mi"})}
	pending := pending_op_record("AAAAAAAA", core.Op_Applied{1, "client", core.Op{op_id = "op", type = .meta, meta = patch}, nil}, {}, {}, context.temp_allocator)

	testing.expect_value(t, pending.payload, `{"op_id":"op","type":"meta","meta":{"square_scale":null,"hex_scale":{"amount":6,"unit":"mi"}}}`)
}

@(test)
a_missing_chamber_is_unknown :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "missing")
	defer os.remove_all(root)

	port := storage_port(&store)

	_, outcome := port.load_chamber(port.user_data, "ABCDEFGH", context.temp_allocator)

	testing.expect_value(t, outcome, core.Chamber_Load.unknown)
}

@(test)
a_chamber_directory_without_a_database_fails_to_load :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "no-database")
	defer os.remove_all(root)

	testing.expect(t, os.make_directory_all(fmt.tprintf("%s/ABCDEFGH", store.chambers_path)) == nil)

	port := storage_port(&store)

	_, outcome := port.load_chamber(port.user_data, "ABCDEFGH", context.temp_allocator)

	testing.expect_value(t, outcome, core.Chamber_Load.failed)
}

first_random_byte :: proc(buffer: []byte) {
	for &value in buffer {
		value = 7
	}
}

second_random_byte :: proc(buffer: []byte) {
	for &value in buffer {
		value = 9
	}
}

@(test)
the_server_secret_survives_a_restart :: proc(t: ^testing.T) {
	_, root := scratch_store(t, "secret")
	defer os.remove_all(root)

	data_dir := fmt.tprintf("%s/data", root)

	first, first_ok := load_server_secret(data_dir, first_random_byte, context.temp_allocator)
	second, second_ok := load_server_secret(data_dir, second_random_byte, context.temp_allocator)

	testing.expect(t, first_ok && second_ok)
	testing.expect_value(t, len(first), SERVER_SECRET_LENGTH)
	testing.expect_value(t, string(second), string(first))
}

@(test)
the_server_secret_is_readable_only_by_its_owner :: proc(t: ^testing.T) {
	_, root := scratch_store(t, "secret-mode")
	defer os.remove_all(root)

	_, ok := load_server_secret(root, first_random_byte, context.temp_allocator)
	testing.expect(t, ok)

	info, err := os.stat(fmt.tprintf("%s/%s", root, SERVER_SECRET_FILE), context.temp_allocator)

	testing.expect(t, err == nil)
	testing.expect_value(t, info.mode, OWNER_ONLY)
}

@(test)
a_truncated_server_secret_is_refused :: proc(t: ^testing.T) {
	_, root := scratch_store(t, "secret-truncated")
	defer os.remove_all(root)

	path := fmt.tprintf("%s/%s", root, SERVER_SECRET_FILE)
	testing.expect(t, os.write_entire_file(path, []byte{1, 2, 3}) == nil)

	_, ok := load_server_secret(root, first_random_byte, context.temp_allocator)

	testing.expect(t, !ok)
}

Commit_Double :: struct {
	failing:       string,
	refusing:      string,
	attempts:      int,
	written:       [dynamic]i64,
	written_state: Maybe(i64),
}

double_commit :: proc(user_data: rawptr, chamber_id: string, batch: []Pending_Op, state: ^Pending_State) -> Chamber_Commit_Outcome {
	double := (^Commit_Double)(user_data)

	if chamber_id == double.failing || chamber_id == double.refusing {
		double.attempts += 1
		return .lost if chamber_id == double.refusing else .retry
	}

	for pending in batch {
		append(&double.written, pending.seq)
	}

	if state != nil {
		double.written_state = state.seq
	}

	return .settled
}

rename_record :: proc(chamber_id: string, seq: i64, allocator: runtime.Allocator) -> Pending_Op {
	applied := core.Op_Applied{seq, "client", core.Op{op_id = "op", type = .meta, meta = core.Meta_Patch{name = "Name"}}, nil}
	change := core.Projection_Change{meta = core.Chamber_Meta{name = "Name", skull = false}}

	return pending_op_record(chamber_id, applied, change, {}, allocator)
}

pending_in :: proc(allocator: runtime.Allocator) -> Pending {
	return Pending{make([dynamic]Pending_Op, allocator), make([dynamic]Pending_State, allocator)}
}

queue_op :: proc(pending: ^Pending, chamber_id: string, seq: i64) {
	append(&pending.ops, rename_record(chamber_id, seq, runtime.heap_allocator()))
}

release_queued :: proc(pending: ^Pending) {
	for len(pending.ops) > 0 {
		chamber_id := strings.clone(pending.ops[0].chamber_id, context.temp_allocator)
		discard_chamber(pending, chamber_id)
	}

	for len(pending.states) > 0 {
		chamber_id := strings.clone(pending.states[0].chamber_id, context.temp_allocator)
		discard_chamber(pending, chamber_id)
	}

	delete(pending.ops)
	delete(pending.states)
}

@(test)
a_failing_chamber_does_not_block_the_others :: proc(t: ^testing.T) {
	pending := pending_in(context.temp_allocator)
	defer release_queued(&pending)

	queue_op(&pending, "AAAAAAAA", 1)
	queue_op(&pending, "BBBBBBBB", 1)
	queue_op(&pending, "AAAAAAAA", 2)
	queue_op(&pending, "BBBBBBBB", 2)

	double := Commit_Double{failing = "AAAAAAAA"}
	double.written = make([dynamic]i64, context.temp_allocator)

	writer_pass(&pending, double_commit, &double)

	testing.expect_value(t, len(double.written), 2)
	testing.expect_value(t, double.written[0], i64(1))
	testing.expect_value(t, double.written[1], i64(2))
	testing.expect_value(t, double.attempts, 1)
	testing.expect_value(t, len(pending.ops), 2)
	testing.expect_value(t, pending.ops[0].seq, i64(1))
	testing.expect_value(t, pending.ops[1].seq, i64(2))
}

@(test)
a_recovered_chamber_writes_its_ops_in_contiguous_order :: proc(t: ^testing.T) {
	pending := pending_in(context.temp_allocator)
	defer release_queued(&pending)

	queue_op(&pending, "AAAAAAAA", 1)
	queue_op(&pending, "AAAAAAAA", 2)

	double := Commit_Double{failing = "AAAAAAAA"}
	double.written = make([dynamic]i64, context.temp_allocator)

	writer_pass(&pending, double_commit, &double)
	queue_op(&pending, "AAAAAAAA", 3)

	double.failing = ""
	writer_pass(&pending, double_commit, &double)

	testing.expect_value(t, len(pending.ops), 0)
	testing.expect_value(t, len(double.written), 3)

	for seq, index in double.written {
		testing.expect_value(t, seq, i64(index + 1))
	}
}

@(test)
stopping_retries_a_bounded_number_of_times :: proc(t: ^testing.T) {
	pending := pending_in(context.allocator)
	defer release_queued(&pending)

	queue_op(&pending, "AAAAAAAA", 1)

	double := Commit_Double{failing = "AAAAAAAA"}
	double.written = make([dynamic]i64)
	defer delete(double.written)

	writer_retry_failed(&pending, double_commit, &double, 2, 0)

	testing.expect_value(t, double.attempts, 2)
	testing.expect_value(t, len(pending.ops), 1)
}

@(test)
a_refused_chamber_loses_its_ops_while_the_others_keep_flushing :: proc(t: ^testing.T) {
	pending := pending_in(context.temp_allocator)
	defer release_queued(&pending)

	queue_op(&pending, "AAAAAAAA", 1)
	queue_op(&pending, "BBBBBBBB", 1)
	queue_op(&pending, "AAAAAAAA", 2)

	double := Commit_Double{refusing = "AAAAAAAA"}
	double.written = make([dynamic]i64, context.temp_allocator)

	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	written := writer_pass(&pending, double_commit, &double)

	context.logger = runner_logger
	testing.expect_value(t, written, 2)
	expect_logged_line(t, logged, "error event=chamber_ops_lost id=AAAAAAAA count=2")
	testing.expect_value(t, double.attempts, 1)
	testing.expect_value(t, len(pending.ops), 0)

	queue_op(&pending, "BBBBBBBB", 2)

	testing.expect_value(t, writer_pass(&pending, double_commit, &double), 0)
	testing.expect_value(t, double.attempts, 1)
	testing.expect_value(t, len(pending.ops), 0)
	testing.expect_value(t, len(double.written), 2)
	testing.expect_value(t, double.written[1], i64(2))
}

@(test)
written_lost_and_retried_ops_are_counted_apart :: proc(t: ^testing.T) {
	pending := pending_in(context.temp_allocator)
	defer release_queued(&pending)

	queue_op(&pending, "AAAAAAAA", 1)
	queue_op(&pending, "BBBBBBBB", 1)
	queue_op(&pending, "BBBBBBBB", 2)
	queue_op(&pending, "CCCCCCCC", 1)

	double := Commit_Double{failing = "AAAAAAAA", refusing = "CCCCCCCC"}
	double.written = make([dynamic]i64, context.temp_allocator)

	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	written, lost := counted_pass(&pending, double_commit, &double)

	context.logger = runner_logger
	testing.expect_value(t, written, 2)
	testing.expect_value(t, lost, 1)

	double.failing = ""
	written, lost = counted_pass(&pending, double_commit, &double)

	testing.expect_value(t, written, 1)
	testing.expect_value(t, lost, 0)
}

@(test)
ops_unwritten_at_stop_are_counted_lost :: proc(t: ^testing.T) {
	pending := pending_in(context.allocator)
	defer release_queued(&pending)

	queue_op(&pending, "AAAAAAAA", 1)
	queue_op(&pending, "AAAAAAAA", 2)
	queue_op(&pending, "BBBBBBBB", 1)

	double := Commit_Double{failing = "AAAAAAAA"}
	double.written = make([dynamic]i64)
	defer delete(double.written)

	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	written, lost := counted_stop(&pending, double_commit, &double, 1, 0)

	context.logger = runner_logger
	testing.expect_value(t, written, 1)
	testing.expect_value(t, lost, 2)
	testing.expect_value(t, len(pending.ops), 2)
}

@(test)
only_environmental_sqlite_failures_are_transient :: proc(t: ^testing.T) {
	SQLITE_ERROR :: 1
	SQLITE_CORRUPT :: 11
	SQLITE_CONSTRAINT :: 19
	SQLITE_MISMATCH :: 20
	SQLITE_IOERR_WRITE :: SQLITE_IOERR | (3 << 8)
	SQLITE_BUSY_SNAPSHOT :: SQLITE_BUSY | (2 << 8)
	SQLITE_CONSTRAINT_PRIMARYKEY :: SQLITE_CONSTRAINT | (6 << 8)

	transients := []c.int {
		SQLITE_PERM,
		SQLITE_BUSY,
		SQLITE_LOCKED,
		SQLITE_NOMEM,
		SQLITE_READONLY,
		SQLITE_INTERRUPT,
		SQLITE_IOERR,
		SQLITE_IOERR_WRITE,
		SQLITE_BUSY_SNAPSHOT,
		SQLITE_FULL,
		SQLITE_CANTOPEN,
		SQLITE_PROTOCOL,
		SQLITE_SCHEMA,
	}

	for transient in transients {
		testing.expect_value(t, ops_write_failure(transient), Ops_Write.transient_failure)
	}

	for permanent in ([]c.int{SQLITE_ERROR, SQLITE_CORRUPT, SQLITE_CONSTRAINT, SQLITE_CONSTRAINT_PRIMARYKEY, SQLITE_MISMATCH}) {
		testing.expect_value(t, ops_write_failure(permanent), Ops_Write.permanent_failure)
	}
}

applied_at :: proc(seq: i64) -> []Pending_Op {
	batch := make([]Pending_Op, 1, context.temp_allocator)
	batch[0] = rename_record("AAAAAAAA", seq, context.temp_allocator)

	return batch
}

created_chamber_db :: proc(t: ^testing.T, store: ^Store, id: string) -> cstring {
	port := storage_port(store)
	testing.expect_value(t, port.create_chamber(port.user_data, stored_chamber(id)), core.Chamber_Creation.created)

	return fmt.ctprintf("%s/%s/%s", store.chambers_path, id, CHAMBER_DB_FILE)
}

loaded_seq :: proc(store: ^Store, id: string) -> i64 {
	port := storage_port(store)
	chamber, _ := port.load_chamber(port.user_data, id, context.temp_allocator)

	return chamber.seq
}

@(test)
a_constraint_violation_loses_the_batch :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "constraint")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	created_chamber_db(t, &store, "AAAAAAAA")

	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_at(1)), Chamber_Commit_Outcome.settled)
	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_at(1)), Chamber_Commit_Outcome.lost)
}

applied_in_order :: proc(seqs: ..i64) -> []Pending_Op {
	batch := make([]Pending_Op, len(seqs), context.temp_allocator)
	for seq, index in seqs {
		batch[index] = rename_record("AAAAAAAA", seq, context.temp_allocator)
	}

	return batch
}

expect_raw_exec :: proc(t: ^testing.T, db_path: cstring, sql: cstring, location := #caller_location) {
	db: rawptr
	defer sqlite3_close(db)

	testing.expect_value(t, sqlite3_open(db_path, &db), c.int(SQLITE_OK), loc = location)
	testing.expect_value(t, sqlite3_exec(db, sql, nil, nil, nil), c.int(SQLITE_OK), loc = location)
}

@(test)
a_created_chamber_loads_back_at_seq_zero :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "seq-zero")
	defer os.remove_all(root)

	created_chamber_db(t, &store, "AAAAAAAA")

	chamber, outcome := loaded_chamber(&store, "AAAAAAAA")

	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, chamber.seq, 0)
}

@(test)
a_load_keeps_the_flushed_seq_after_the_op_log_is_emptied :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "seq-emptied")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")

	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_in_order(1, 2, 3)), Chamber_Commit_Outcome.settled)
	expect_raw_exec(t, db_path, "DELETE FROM ops")

	chamber, outcome := loaded_chamber(&store, "AAAAAAAA")

	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, chamber.seq, 3)
}

@(test)
a_load_keeps_the_flushed_seq_when_the_newest_ops_are_missing :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "seq-newest-missing")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")

	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_in_order(1, 2, 3)), Chamber_Commit_Outcome.settled)
	expect_raw_exec(t, db_path, "DELETE FROM ops WHERE seq = 3")

	chamber, outcome := loaded_chamber(&store, "AAAAAAAA")

	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, chamber.seq, 3)
}

@(test)
a_database_without_a_stored_seq_fails_to_load :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "seq-absent")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")

	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_in_order(1)), Chamber_Commit_Outcome.settled)
	expect_raw_exec(t, db_path, "DELETE FROM meta WHERE key = 'seq'")

	_, outcome := loaded_chamber(&store, "AAAAAAAA")

	testing.expect_value(t, outcome, core.Chamber_Load.failed)
}

@(test)
a_lost_batch_leaves_the_stored_seq_unchanged :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "seq-lost")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	created_chamber_db(t, &store, "AAAAAAAA")

	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_in_order(1, 2)), Chamber_Commit_Outcome.settled)
	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_in_order(3, 2)), Chamber_Commit_Outcome.lost)

	chamber, outcome := loaded_chamber(&store, "AAAAAAAA")

	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, chamber.seq, 2)
}

@(test)
a_created_database_records_model_version_11 :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "model-version")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")

	db: rawptr
	defer sqlite3_close(db)
	testing.expect_value(t, sqlite3_open(db_path, &db), c.int(SQLITE_OK))

	statement: rawptr
	defer sqlite3_finalize(statement)
	testing.expect_value(t, sqlite3_prepare_v2(db, "PRAGMA user_version", -1, &statement, nil), c.int(SQLITE_OK))
	testing.expect_value(t, sqlite3_step(statement), c.int(SQLITE_ROW))
	testing.expect_value(t, sqlite3_column_int64(statement, 0), i64(11))
}

@(test)
a_failed_flush_logs_the_database_error :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "constraint-reason")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	created_chamber_db(t, &store, "AAAAAAAA")
	commit_chamber_ops(&store, "AAAAAAAA", applied_at(1))

	batch := make([]Pending_Op, 2, context.temp_allocator)
	batch[0] = rename_record("AAAAAAAA", 2, context.temp_allocator)
	batch[1] = rename_record("AAAAAAAA", 1, context.temp_allocator)

	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	commit_chamber_ops(&store, "AAAAAAAA", batch)

	context.logger = runner_logger
	expect_logged_line(t, logged, "warn event=chamber_flush_failed id=AAAAAAAA count=2 reason=\"UNIQUE constraint failed: ops.seq\" transient=false")
}

@(test)
a_locked_database_keeps_the_batch_for_a_retry :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "locked")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")

	holder: rawptr
	testing.expect_value(t, sqlite3_open(db_path, &holder), c.int(SQLITE_OK))
	testing.expect_value(t, sqlite3_exec(holder, "BEGIN IMMEDIATE", nil, nil, nil), c.int(SQLITE_OK))

	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_at(1)), Chamber_Commit_Outcome.retry)

	sqlite3_exec(holder, "ROLLBACK", nil, nil, nil)
	sqlite3_close(holder)

	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_at(1)), Chamber_Commit_Outcome.settled)
	testing.expect_value(t, loaded_seq(&store, "AAAAAAAA"), 1)
}

@(test)
a_refused_chamber_does_not_stop_another_from_flushing :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "refused-other")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	created_chamber_db(t, &store, "AAAAAAAA")
	created_chamber_db(t, &store, "BBBBBBBB")
	commit_chamber_ops(&store, "AAAAAAAA", applied_at(1))

	pending := pending_in(context.temp_allocator)
	defer release_queued(&pending)

	queue_op(&pending, "AAAAAAAA", 1)
	queue_op(&pending, "BBBBBBBB", 1)
	queue_op(&pending, "BBBBBBBB", 2)

	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	written := writer_pass(&pending, commit_chamber_ops, &store)

	context.logger = runner_logger
	testing.expect_value(t, written, 1)
	expect_logged_line(t, logged, "error event=chamber_ops_lost id=AAAAAAAA count=1")
	testing.expect_value(t, len(pending.ops), 0)
	testing.expect_value(t, loaded_seq(&store, "BBBBBBBB"), 2)
}

// Each line as `<level> <text>`, the level named as the log names it.
Logged_Lines :: struct {
	lines: [dynamic]string,
}

capturing_logger :: proc(logged: ^Logged_Lines) -> log.Logger {
	capture :: proc(data: rawptr, level: log.Level, text: string, _: log.Options, _ := #caller_location) {
		append(&(^Logged_Lines)(data).lines, fmt.tprintf("%s %s", logfmt.level_name(level), text))
	}

	return log.Logger{capture, logged, .Debug, nil}
}

expect_logged_line :: proc(t: ^testing.T, logged: Logged_Lines, expected: string, location := #caller_location) {
	for line in logged.lines {
		if line == expected {
			return
		}
	}

	testing.expectf(t, false, "no logged line %q among %v", expected, logged.lines, loc = location)
}

loaded_chamber :: proc(store: ^Store, id: string) -> (core.Stored_Chamber, core.Chamber_Load) {
	port := storage_port(store)

	return port.load_chamber(port.user_data, id, context.temp_allocator)
}

chamber_directory_listing :: proc(store: ^Store, id: string) -> string {
	entries, _ := os.read_all_directory_by_path(fmt.tprintf("%s/%s", store.chambers_path, id), context.temp_allocator)
	names := make([dynamic]string, context.temp_allocator)

	for entry in entries {
		append(&names, entry.name)
	}

	slice.sort(names[:])

	return strings.join(names[:], ",", context.temp_allocator)
}

@(test)
a_load_sees_commits_still_in_the_wal :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "load-wal")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")

	writer: rawptr
	testing.expect_value(t, sqlite3_open(db_path, &writer), c.int(SQLITE_OK))
	defer sqlite3_close(writer)
	testing.expect_value(t, sqlite3_exec(writer, "SELECT COUNT(*) FROM ops", nil, nil, nil), c.int(SQLITE_OK))

	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_at(1)), Chamber_Commit_Outcome.settled)
	testing.expect(t, os.exists(fmt.tprintf("%s-wal", db_path)))

	chamber, outcome := loaded_chamber(&store, "AAAAAAAA")

	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, chamber.seq, 1)
	testing.expect_value(t, chamber.meta.name, "Name")
}

@(test)
a_load_sees_commits_after_a_checkpoint :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "load-checkpoint")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")

	writer: rawptr
	testing.expect_value(t, sqlite3_open(db_path, &writer), c.int(SQLITE_OK))
	defer sqlite3_close(writer)
	testing.expect_value(t, sqlite3_exec(writer, "SELECT COUNT(*) FROM ops", nil, nil, nil), c.int(SQLITE_OK))

	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_at(1)), Chamber_Commit_Outcome.settled)
	testing.expect_value(t, sqlite3_exec(writer, "PRAGMA wal_checkpoint(TRUNCATE)", nil, nil, nil), c.int(SQLITE_OK))
	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_at(2)), Chamber_Commit_Outcome.settled)

	chamber, outcome := loaded_chamber(&store, "AAAAAAAA")

	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, chamber.seq, 2)
}

@(test)
a_load_leaves_a_closed_database_untouched :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "load-untouched")
	defer os.remove_all(root)

	created_chamber_db(t, &store, "AAAAAAAA")
	commit_chamber_ops(&store, "AAAAAAAA", applied_at(1))

	db_file := fmt.tprintf("%s/AAAAAAAA/%s", store.chambers_path, CHAMBER_DB_FILE)
	before_bytes, before_bytes_err := os.read_entire_file(db_file, context.temp_allocator)
	before_info, before_info_err := os.stat(db_file, context.temp_allocator)

	chamber, outcome := loaded_chamber(&store, "AAAAAAAA")
	loaded_chamber(&store, "AAAAAAAA")

	after_bytes, after_bytes_err := os.read_entire_file(db_file, context.temp_allocator)
	after_info, after_info_err := os.stat(db_file, context.temp_allocator)

	testing.expect(t, before_bytes_err == nil && before_info_err == nil && after_bytes_err == nil && after_info_err == nil)
	testing.expect(t, len(before_bytes) > 0)

	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, chamber.seq, 1)
	testing.expect(t, slice.equal(before_bytes, after_bytes))
	testing.expect(t, before_info.modification_time == after_info.modification_time)
}

@(test)
a_load_after_a_crash_leaves_the_wal_unchecked :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "load-crash")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")

	writer: rawptr
	testing.expect_value(t, sqlite3_open(db_path, &writer), c.int(SQLITE_OK))
	defer sqlite3_close(writer)
	testing.expect_value(t, sqlite3_exec(writer, "SELECT COUNT(*) FROM ops", nil, nil, nil), c.int(SQLITE_OK))

	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_at(1)), Chamber_Commit_Outcome.settled)

	crashed_directory := fmt.tprintf("%s/BBBBBBBB", store.chambers_path)
	testing.expect(t, os.make_directory_all(crashed_directory) == nil)

	crashed_db := fmt.tprintf("%s/%s", crashed_directory, CHAMBER_DB_FILE)
	testing.expect(t, os.copy_file(crashed_db, string(db_path)) == nil)
	testing.expect(t, os.copy_file(fmt.tprintf("%s-wal", crashed_db), fmt.tprintf("%s-wal", db_path)) == nil)

	before_bytes, before_err := os.read_entire_file(crashed_db, context.temp_allocator)
	testing.expect(t, before_err == nil)

	chamber, outcome := loaded_chamber(&store, "BBBBBBBB")

	after_bytes, after_err := os.read_entire_file(crashed_db, context.temp_allocator)
	testing.expect(t, after_err == nil)

	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, chamber.seq, 1)
	testing.expect(t, slice.equal(before_bytes, after_bytes))
	testing.expect(t, os.exists(fmt.tprintf("%s-wal", crashed_db)))
}

@(test)
a_missing_database_creates_nothing_on_load :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "load-nothing")
	defer os.remove_all(root)

	testing.expect(t, os.make_directory_all(fmt.tprintf("%s/ABCDEFGH", store.chambers_path)) == nil)

	_, outcome := loaded_chamber(&store, "ABCDEFGH")

	testing.expect_value(t, outcome, core.Chamber_Load.failed)
	testing.expect_value(t, chamber_directory_listing(&store, "ABCDEFGH"), "")
}

@(test)
only_a_readable_listing_without_the_chamber_counts_as_removed :: proc(t: ^testing.T) {
	present := []os.File_Info{{name = "BBBBBBBB"}, {name = "AAAAAAAA"}}
	absent := []os.File_Info{{name = "BBBBBBBB"}}

	testing.expect(t, chamber_entry_removed(absent, nil, "AAAAAAAA"))
	testing.expect(t, !chamber_entry_removed(present, nil, "AAAAAAAA"))
	testing.expect(t, !chamber_entry_removed(nil, os.Platform_Error(13), "AAAAAAAA"))
	testing.expect(t, !chamber_entry_removed(nil, os.General_Error.Not_Exist, "AAAAAAAA"))
}

queued_applied :: proc() -> []Pending_Op {
	return applied_at(1)
}

@(test)
a_chamber_removed_under_a_readable_store_loses_its_ops :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "removed")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	testing.expect(t, os.make_directory_all(store.chambers_path) == nil)

	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", queued_applied()), Chamber_Commit_Outcome.lost)
	testing.expect(t, !has_unwritten_ops(&store, "AAAAAAAA"))
}

@(test)
a_removed_chamber_reports_its_dropped_ops_at_error :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "removed-reported")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	created_chamber_db(t, &store, "AAAAAAAA")
	created_chamber_db(t, &store, "BBBBBBBB")
	testing.expect(t, os.remove_all(fmt.tprintf("%s/AAAAAAAA", store.chambers_path)) == nil)

	pending := pending_in(context.temp_allocator)
	defer release_queued(&pending)

	queue_op(&pending, "AAAAAAAA", 1)
	queue_op(&pending, "AAAAAAAA", 2)
	queue_op(&pending, "BBBBBBBB", 1)

	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	lost := writer_pass(&pending, commit_chamber_ops, &store)

	context.logger = runner_logger
	testing.expect_value(t, lost, 2)
	expect_logged_line(t, logged, "error event=chamber_ops_lost id=AAAAAAAA count=2")
	testing.expect_value(t, len(pending.ops), 0)
	testing.expect_value(t, loaded_seq(&store, "BBBBBBBB"), 1)
	testing.expect(t, !has_unwritten_ops(&store, "AAAAAAAA"))
}

@(test)
ops_are_retained_when_the_chambers_directory_is_missing :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "unmounted")
	defer os.remove_all(root)

	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", queued_applied()), Chamber_Commit_Outcome.retry)
}

@(test)
an_image_is_stored_once_and_read_back :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "image")
	defer os.remove_all(root)

	port := storage_port(&store)
	content := []byte{1, 2, 3, 4}

	testing.expect_value(t, port.write_image(port.user_data, "ABCDEFGH", "a.png", content, 8), core.Image_Write.stored)
	testing.expect_value(t, port.write_image(port.user_data, "ABCDEFGH", "a.png", content, 8), core.Image_Write.stored)

	reader, size, outcome := port.open_image(port.user_data, "ABCDEFGH", "a.png")
	defer port.close_image(reader)

	read: [8]byte
	count, ok := port.read_image_chunk(reader, read[:])

	testing.expect_value(t, outcome, core.Image_Read.found)
	testing.expect_value(t, size, 4)
	testing.expect(t, ok)
	testing.expect_value(t, count, 4)
}

Racing_Upload :: struct {
	store:   ^Store,
	start:   ^sync.Barrier,
	file:    string,
	content: []byte,
	outcome: core.Image_Write,
}

@(test)
racing_uploads_stay_within_the_chamber_limit :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "image-quota-race")
	defer os.remove_all(root)

	files := [8]string{"a.png", "b.png", "c.png", "d.png", "e.png", "f.png", "g.png", "h.png"}
	uploads: [len(files)]Racing_Upload
	workers: [len(files)]^thread.Thread

	content := make([]byte, 1 << 20, context.temp_allocator)

	start: sync.Barrier
	sync.barrier_init(&start, len(files))

	for file, index in files {
		uploads[index] = Racing_Upload{&store, &start, file, content, .failed}
		workers[index] = thread.create_and_start_with_poly_data(&uploads[index], proc(upload: ^Racing_Upload) {
			open_image(upload.store, "ABCDEFGH", "warm-up.png")
			sync.barrier_wait(upload.start)
			upload.outcome = write_image(upload.store, "ABCDEFGH", upload.file, upload.content, 2 * len(upload.content) + 1)
		})
	}

	stored := 0
	for worker, index in workers {
		thread.join(worker)
		thread.destroy(worker)

		if uploads[index].outcome == .stored {
			stored += 1
		} else {
			testing.expect_value(t, uploads[index].outcome, core.Image_Write.quota_exceeded)
		}
	}

	testing.expect_value(t, stored, 2)
}

@(test)
a_further_distinct_image_over_the_chamber_limit_is_refused :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "image-quota")
	defer os.remove_all(root)

	port := storage_port(&store)
	content := []byte{1, 2, 3, 4}

	testing.expect_value(t, port.write_image(port.user_data, "ABCDEFGH", "a.png", content, 6), core.Image_Write.stored)
	testing.expect_value(t, port.write_image(port.user_data, "ABCDEFGH", "b.png", content, 6), core.Image_Write.quota_exceeded)
}

@(test)
a_stored_image_leaves_no_staging_file :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "image-staging")
	defer os.remove_all(root)

	port := storage_port(&store)
	port.write_image(port.user_data, "ABCDEFGH", "a.png", []byte{1}, 8)

	directory, _ := filepath.join({store.chambers_path, "ABCDEFGH", IMAGES_DIRECTORY}, context.temp_allocator)
	entries, _ := os.read_all_directory_by_path(directory, context.temp_allocator)

	testing.expect_value(t, len(entries), 1)
}

@(test)
an_image_another_chamber_stored_is_missing :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "image-other")
	defer os.remove_all(root)

	port := storage_port(&store)
	port.write_image(port.user_data, "ABCDEFGH", "a.png", []byte{1}, 8)

	_, _, outcome := port.open_image(port.user_data, "JKMNPQRS", "a.png")

	testing.expect_value(t, outcome, core.Image_Read.missing)
}

UNSAFE_NAMES :: [?]string{"..", ".", "a/b", "a\\b", "", "a\x00b", "../escape"}

expect_nothing_created_outside_chambers :: proc(t: ^testing.T, store: Store, root: string) {
	outer, outer_err := os.read_all_directory_by_path(root, context.temp_allocator)
	testing.expect(t, outer_err == nil)

	for entry in outer {
		testing.expect_value(t, entry.name, CHAMBERS_DIRECTORY)
	}

	inner, _ := os.read_all_directory_by_path(store.chambers_path, context.temp_allocator)
	testing.expect_value(t, len(inner), 0)
}

@(test)
an_unsafe_chamber_id_fails_to_load :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "unsafe-load")
	defer os.remove_all(root)

	port := storage_port(&store)

	for name in UNSAFE_NAMES {
		_, outcome := port.load_chamber(port.user_data, name, context.temp_allocator)
		testing.expect_value(t, outcome, core.Chamber_Load.failed)
	}

	expect_nothing_created_outside_chambers(t, store, root)
}

@(test)
an_unsafe_chamber_id_is_not_created :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "unsafe-create")
	defer os.remove_all(root)

	port := storage_port(&store)

	for name in UNSAFE_NAMES {
		testing.expect_value(t, port.create_chamber(port.user_data, stored_chamber(name)), core.Chamber_Creation.failed)
	}

	expect_nothing_created_outside_chambers(t, store, root)
}

@(test)
ops_of_an_unsafe_chamber_id_are_not_committed :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "unsafe-ops")
	defer os.remove_all(root)

	port := storage_port(&store)
	testing.expect_value(t, port.create_chamber(port.user_data, stored_chamber("ABCDEFGH")), core.Chamber_Creation.created)

	names := [?]string{"..", ".", "a/b", "a\\b", "", "a\x00b", "../escape", "x/../ABCDEFGH", "ABCDEFGH/../ABCDEFGH"}

	for name in names {
		testing.expect_value(t, commit_chamber_ops(&store, name, queued_applied()), Chamber_Commit_Outcome.lost)
	}

	chamber, outcome := port.load_chamber(port.user_data, "ABCDEFGH", context.temp_allocator)
	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, chamber.seq, 0)

	outer, _ := os.read_all_directory_by_path(root, context.temp_allocator)
	for entry in outer {
		testing.expect_value(t, entry.name, CHAMBERS_DIRECTORY)
	}
}

@(test)
an_image_of_an_unsafe_chamber_id_or_file_is_not_written :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "unsafe-write")
	defer os.remove_all(root)

	port := storage_port(&store)
	content := []byte{1, 2, 3, 4}

	for name in UNSAFE_NAMES {
		testing.expect_value(t, port.write_image(port.user_data, name, "a.png", content, 8), core.Image_Write.failed)
		testing.expect_value(t, port.write_image(port.user_data, "ABCDEFGH", name, content, 8), core.Image_Write.failed)
	}

	expect_nothing_created_outside_chambers(t, store, root)
}

@(test)
an_image_of_an_unsafe_chamber_id_or_file_fails_to_open :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "unsafe-open")
	defer os.remove_all(root)

	port := storage_port(&store)

	for name in UNSAFE_NAMES {
		_, _, by_chamber := port.open_image(port.user_data, name, "a.png")
		_, _, by_file := port.open_image(port.user_data, "ABCDEFGH", name)

		testing.expect_value(t, by_chamber, core.Image_Read.failed)
		testing.expect_value(t, by_file, core.Image_Read.failed)
	}

	expect_nothing_created_outside_chambers(t, store, root)
}

object_change_at :: proc(seq: i64, change: core.Projection_Change) -> []Pending_Op {
	batch := make([]Pending_Op, 1, context.temp_allocator)
	applied := core.Op_Applied{seq, "client", core.Op{op_id = "op", type = .add}, nil}
	batch[0] = pending_op_record("AAAAAAAA", applied, change, {}, context.temp_allocator)

	return batch
}

Projected :: struct {
	count:  int,
	x:      f64,
	props:  string,
}

projected_objects :: proc(db_path: cstring) -> (projected: Projected) {
	db: rawptr
	defer sqlite3_close(db)
	sqlite3_open(db_path, &db)

	statement: rawptr
	defer sqlite3_finalize(statement)
	sqlite3_prepare_v2(db, "SELECT COUNT(*), COALESCE(MAX(x), 0), COALESCE(MIN(props), '') FROM objects", -1, &statement, nil)

	if sqlite3_step(statement) == SQLITE_ROW {
		projected.count = int(sqlite3_column_int64(statement, 0))
		projected.x = sqlite3_column_double(statement, 1)
		projected.props = strings.clone(column_text_for_test(statement, 2), context.temp_allocator)
	}

	return projected
}

column_text_for_test :: proc(statement: rawptr, column: c.int) -> string {
	text := sqlite3_column_text(statement, column)
	return string(text[:sqlite3_column_bytes(statement, column)])
}

@(test)
committed_changes_maintain_the_objects_projection :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "projection")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")

	note := core.Object{id = "a", kind = .note, x = 1, y = 2, w = 30, h = 40, z = 1, props = core.Note_Props{"t", "red", 12, true}}
	moved := note
	moved.x = 9
	other := note
	other.id = "b"

	commit_chamber_ops(&store, "AAAAAAAA", object_change_at(1, {upserted = {note}}))
	added := projected_objects(db_path)
	testing.expect_value(t, added.count, 1)
	testing.expect_value(t, added.props, `{"text":"t","color":"red","size":12,"wrap":true}`)

	commit_chamber_ops(&store, "AAAAAAAA", object_change_at(2, {upserted = {moved}}))
	updated := projected_objects(db_path)
	testing.expect_value(t, updated.count, 1)
	testing.expect_value(t, updated.x, 9)

	commit_chamber_ops(&store, "AAAAAAAA", object_change_at(3, {upserted = {other}}))
	commit_chamber_ops(&store, "AAAAAAAA", object_change_at(4, {removed = {"a"}}))
	testing.expect_value(t, projected_objects(db_path).count, 1)

	commit_chamber_ops(&store, "AAAAAAAA", object_change_at(5, {removed = {"b"}}))
	testing.expect_value(t, projected_objects(db_path).count, 0)
	testing.expect_value(t, loaded_seq(&store, "AAAAAAAA"), 5)
}

@(test)
a_stored_update_payload_lists_only_the_patched_fields :: proc(t: ^testing.T) {
	update := core.Op{op_id = "op", type = .update, id = "a", kind = .note, patch = core.Object_Patch{x = 9}}
	pending := pending_op_record("AAAAAAAA", core.Op_Applied{1, "client", update, nil}, {}, {}, context.temp_allocator)

	testing.expect(t, strings.has_prefix(pending.payload, `{"op_id":"op","type":"update","id":"a","kind":"note","patch":{"x":9`))
	testing.expect(t, strings.has_suffix(pending.payload, "}}"))
	testing.expect(t, !strings.contains(pending.payload, `"y"`))
	testing.expect(t, !strings.contains(pending.payload, `"object"`))
}

@(test)
a_stored_room_delete_payload_carries_its_effects_and_deleted_ids :: proc(t: ^testing.T) {
	delete_op := core.Op{op_id = "op", type = .delete, id = "hall", deleted = []string{"scrap"}}
	effects := []core.Effect{{"scrap", core.Object_Patch{parent = "", x = 105, y = 106}}}
	pending := pending_op_record("AAAAAAAA", core.Op_Applied{1, "client", delete_op, effects}, {}, {}, context.temp_allocator)

	testing.expect(t, strings.has_prefix(pending.payload, `{"op_id":"op","type":"delete","id":"hall","effects":[{"id":"scrap","patch":{"parent":"","x":105`))
	testing.expect(t, strings.contains(pending.payload, `"y":106`))
	testing.expect(t, strings.has_suffix(pending.payload, `,"deleted":["scrap"]}`))
}

@(test)
a_stored_delete_payload_carries_a_line_conversion_as_its_ends :: proc(t: ^testing.T) {
	ends := []core.Line_End{core.Free_End{110, 90}, core.Attached_End{"scrap"}}
	effects := []core.Effect{{"rope", core.Line_Conversion{ends}}}
	pending := pending_op_record("AAAAAAAA", core.Op_Applied{1, "client", core.Op{op_id = "op", type = .delete, id = "hall"}, effects}, {}, {}, context.temp_allocator)

	testing.expect_value(t, pending.payload, `{"op_id":"op","type":"delete","id":"hall","effects":[{"id":"rope","points":[{"dx":110,"dy":90},{"object":"scrap"}]}]}`)
}

@(test)
projected_objects_load_back_with_their_props :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "objects")
	defer os.remove_all(root)

	created_chamber_db(t, &store, "AAAAAAAA")

	ends := []core.Line_End{core.Free_End{3, -4}, core.Attached_End{"hall"}}
	vertices := []core.Vertex{{0, 0}, {1, 0.5}, {0, 1}}
	written := []core.Object {
		{id = "hall", kind = .room, x = 10, y = 20, w = 30, h = 40, z = 1, props = core.Room_Props{.ellipse, "Hall", "#d9d2c3", nil, core.Label_Offset{5, -3}}},
		{id = "path", kind = .line, z = 2, props = core.Line_Props{weight = .bold, dash = .dotted, color = "#6b5b45", label = "Path", points = ends, bends = {{25, -50}}}},
		{id = "trail", kind = .line, z = 8, props = core.Line_Props{weight = .fine, dash = .dashed, color = "#4a4036", label = "Trail", points = ends, decorations = {.double, .crossed}}},
		{id = "map", kind = .image, parent = "hall", x = 1, y = 2, w = 300, h = 200, rot = 90, z = 3, props = core.Image_Props{"abc.png", 300, 200, "Cellar", core.Label_Offset{0, 12}}},
		{id = "scrap", kind = .note, x = 1, y = 2, w = 30, h = 40, z = 4, props = core.Note_Props{"Scrap", "red", 12, false}},
		{id = "altar", kind = .poi, x = 5, y = 6, w = 7, h = 8, z = 5, props = core.Poi_Props{shape = .poly, color = "#9fc5e8", points = vertices, icon = .star}},
		{id = "gate", kind = .poi, parent = "hall", x = 5, y = 5, w = 10, h = 10, z = 6, props = core.Poi_Props{shape = .rect, label = "Gate", color = "#c9a66b", label_at = core.Label_Offset{0, 8}}},
		{id = "statue", kind = .poi, x = 15, y = 5, z = 7, props = core.Poi_Props{shape = .point, label = "Statue", color = "#c9a66b", icon = .cross}},
		{id = "pool", kind = .poi, x = 20, y = 10, w = 30, h = 20, z = 8, props = core.Poi_Props{shape = .ellipse, label = "Pool", color = "#9fc5e8"}},
		{id = "keep", kind = .frame, x = 0, y = 0, w = 200, h = 150, z = 9, props = core.Frame_Props{weight = .hair, dash = .dotted, color = "#4a4036", label = "Keep", label_at = core.Label_Offset{4, 2}}},
		{id = "crypt", kind = .frame, x = 300, y = 0, w = 200, h = 150, z = 11, props = core.Frame_Props{weight = .fine, dash = .solid, color = "#4a4036", label = "Crypt", square_scale = core.Scale{1.5, "m"}, hex_scale = core.Scale{0.125, "league"}}},
		{id = "tile", kind = .hex, parent = "keep", x = 10.125, y = 20.25, w = 34.64101615137754, h = 40, z = 10, props = core.Hex_Props{orientation = .pointy, label = "Tile", color = "#d9d2c3", label_at = core.Label_Offset{2.125, -3.25}}},
	}
	commit_chamber_ops(&store, "AAAAAAAA", object_change_at(1, {upserted = written}))

	port := storage_port(&store)
	loaded, ok := port.load_objects(port.user_data, "AAAAAAAA", context.temp_allocator)

	testing.expect(t, ok)
	testing.expect_value(t, len(loaded), len(written))

	for expected in written {
		found := false

		for object in loaded {
			if object.id == expected.id {
				found = true
				expect_same_object(t, object, expected)
			}
		}

		testing.expectf(t, found, "object %q did not load back", expected.id)
	}
}

expect_same_object :: proc(t: ^testing.T, loaded: core.Object, expected: core.Object) {
	testing.expect_value(t, loaded.kind, expected.kind)
	testing.expect_value(t, loaded.parent, expected.parent)
	testing.expect_value(t, [6]f64{loaded.x, loaded.y, loaded.w, loaded.h, loaded.rot, f64(loaded.z)}, [6]f64{expected.x, expected.y, expected.w, expected.h, expected.rot, f64(expected.z)})

	switch props in expected.props {
	case core.Room_Props:
		expect_same_outline(t, loaded.props.(core.Room_Props), props)

	case core.Poi_Props:
		poi := loaded.props.(core.Poi_Props)
		expect_same_outline(t, poi, props)
		testing.expect_value(t, poi.icon, props.icon)

	case core.Line_Props:
		line := loaded.props.(core.Line_Props)
		testing.expect_value(t, line.weight, props.weight)
		testing.expect_value(t, line.dash, props.dash)
		testing.expect_value(t, len(line.decorations), len(props.decorations))
		for decoration, index in props.decorations {
			testing.expect_value(t, line.decorations[index], decoration)
		}
		testing.expect_value(t, len(line.bends), len(props.bends))
		for bend, index in props.bends {
			testing.expect_value(t, line.bends[index], bend)
		}
		testing.expect_value(t, line.color, props.color)
		testing.expect_value(t, line.label, props.label)
		testing.expect_value(t, line.label_at, props.label_at)
		testing.expect_value(t, len(line.points), len(props.points))
		for end, index in props.points {
			testing.expect_value(t, line.points[index], end)
		}

	case core.Image_Props:
		testing.expect_value(t, loaded.props.(core.Image_Props), props)

	case core.Note_Props:
		testing.expect_value(t, loaded.props.(core.Note_Props), props)

	case core.Hex_Props:
		testing.expect_value(t, loaded.props.(core.Hex_Props), props)

	case core.Frame_Props:
		frame := loaded.props.(core.Frame_Props)
		testing.expect_value(t, frame.weight, props.weight)
		testing.expect_value(t, frame.dash, props.dash)
		testing.expect_value(t, frame.color, props.color)
		testing.expect_value(t, frame.label, props.label)
		testing.expect_value(t, frame.label_at, props.label_at)
		testing.expect_value(t, frame.square_scale, props.square_scale)
		testing.expect_value(t, frame.hex_scale, props.hex_scale)
	}
}

expect_same_outline :: proc(t: ^testing.T, loaded: $T, expected: T) {
	testing.expect_value(t, loaded.shape, expected.shape)
	testing.expect_value(t, loaded.label, expected.label)
	testing.expect_value(t, loaded.color, expected.color)
	loaded_points, loaded_carried := loaded.points.?
	expected_points, expected_carried := expected.points.?
	testing.expect_value(t, loaded_carried, expected_carried)
	testing.expect(t, slice.equal(loaded_points, expected_points))
	testing.expect_value(t, loaded.label_at, expected.label_at)
}

@(test)
a_frame_stored_without_scales_loads_setting_none :: proc(t: ^testing.T) {
	row := Object_Row{id = "keep", kind = .frame, w = 200, h = 150, props = `{"weight":"fine","dash":"solid","color":"#4a4036","label":"Keep"}`}

	object, ok := object_from_row(row, context.temp_allocator)

	testing.expect(t, ok)
	testing.expect_value(t, object.props.(core.Frame_Props), core.Frame_Props{weight = .fine, dash = .solid, color = "#4a4036", label = "Keep"})
}

@(test)
a_poi_stored_without_a_shape_loads_as_a_rect :: proc(t: ^testing.T) {
	row := Object_Row{id = "gate", kind = .poi, w = 10, h = 10, props = `{"label":"Gate","color":"#c9a66b"}`}

	object, ok := object_from_row(row, context.temp_allocator)

	testing.expect(t, ok)
	testing.expect_value(t, object.props.(core.Poi_Props).shape, core.Poi_Shape.rect)
	testing.expect_value(t, object.props.(core.Poi_Props).label, "Gate")
}

@(test)
a_poi_stored_without_an_icon_loads_without_one :: proc(t: ^testing.T) {
	row := Object_Row{id = "gate", kind = .poi, w = 10, h = 10, props = `{"shape":"rect","label":"Gate","color":"#c9a66b"}`}

	object, ok := object_from_row(row, context.temp_allocator)

	testing.expect(t, ok)
	testing.expect_value(t, object.props.(core.Poi_Props).icon, nil)
}

@(test)
a_poi_stored_with_an_unknown_icon_loads_without_one :: proc(t: ^testing.T) {
	row := Object_Row{id = "gate", kind = .poi, w = 10, h = 10, props = `{"shape":"rect","label":"Gate","color":"#c9a66b","icon":"skull"}`}

	object, ok := object_from_row(row, context.temp_allocator)

	testing.expect(t, ok)
	testing.expect_value(t, object.props.(core.Poi_Props).icon, nil)
	testing.expect_value(t, object.props.(core.Poi_Props).label, "Gate")
}

@(test)
an_image_stored_without_a_label_loads_with_an_empty_label :: proc(t: ^testing.T) {
	row := Object_Row{id = "map", kind = .image, w = 300, h = 200, props = `{"file":"abc.png","natural_w":300,"natural_h":200}`}

	object, ok := object_from_row(row, context.temp_allocator)

	testing.expect(t, ok)
	testing.expect_value(t, object.props.(core.Image_Props), core.Image_Props{"abc.png", 300, 200, "", nil})
}

@(test)
note_text_is_stored_as_utf8 :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "utf8-text")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")

	text := "\xd0\x91\xd0\xbe\n\xf0\x9f\x8e\xb2\x7f"
	note := core.Object{id = "a", kind = .note, w = 30, h = 40, z = 1, props = core.Note_Props{text, "red", 12, true}}
	change := core.Projection_Change{upserted = {note}}
	add := core.Op{op_id = "op", type = .add, object = note}

	commit_chamber_ops(&store, "AAAAAAAA", object_change_at(1, change))
	pending := pending_op_record("AAAAAAAA", core.Op_Applied{1, "client", add, nil}, change, {}, context.temp_allocator)

	written := "\xd0\x91\xd0\xbe" + `\n` + "\xf0\x9f\x8e\xb2" + `\u007f`
	testing.expect_value(t, projected_objects(db_path).props, strings.concatenate({`{"text":"`, written, `","color":"red","size":12,"wrap":true}`}, context.temp_allocator))
	testing.expect(t, strings.contains(pending.payload, strings.concatenate({`"text":"`, written, `"`}, context.temp_allocator)))

	port := storage_port(&store)
	loaded, ok := port.load_objects(port.user_data, "AAAAAAAA", context.temp_allocator)

	testing.expect(t, ok)
	testing.expect_value(t, len(loaded), 1)
	testing.expect_value(t, loaded[0].props.(core.Note_Props).text, text)
}

@(test)
a_note_stored_with_escaped_text_loads_its_text :: proc(t: ^testing.T) {
	row := Object_Row{id = "scrap", kind = .note, w = 30, h = 40, props = `{"text":"\u0411\u043e \ud83c\udfb2 \u00e9","color":"#ffd966","size":14,"wrap":true}`}

	object, ok := object_from_row(row, context.temp_allocator)

	testing.expect(t, ok)
	testing.expect_value(t, object.props.(core.Note_Props).text, "\xd0\x91\xd0\xbe \xf0\x9f\x8e\xb2 \xc3\xa9")
}

@(test)
a_chamber_without_objects_loads_none :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "no-objects")
	defer os.remove_all(root)

	created_chamber_db(t, &store, "AAAAAAAA")

	port := storage_port(&store)
	loaded, ok := port.load_objects(port.user_data, "AAAAAAAA", context.temp_allocator)

	testing.expect(t, ok)
	testing.expect_value(t, len(loaded), 0)
}

@(test)
appended_ops_stay_unwritten_until_the_writer_writes_them :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "unwritten")
	defer os.remove_all(root)

	created_chamber_db(t, &store, "AAAAAAAA")
	writer_start(&store, 60, 100000)
	port := storage_port(&store)

	testing.expect(t, !port.has_unwritten_ops(port.user_data, "AAAAAAAA"))

	applied := core.Op_Applied{seq = 1, client_id = "client", op = core.Op{op_id = "op-1", type = .meta}}
	port.append_op(port.user_data, "AAAAAAAA", applied, time.now(), core.Projection_Change{})
	testing.expect(t, port.has_unwritten_ops(port.user_data, "AAAAAAAA"))
	testing.expect(t, !port.has_unwritten_ops(port.user_data, "BBBBBBBB"))

	port.request_flush(port.user_data)
	deadline := time.time_add(time.now(), 5 * time.Second)
	for port.has_unwritten_ops(port.user_data, "AAAAAAAA") && time.diff(time.now(), deadline) > 0 {
		time.sleep(10 * time.Millisecond)
	}

	testing.expect(t, !port.has_unwritten_ops(port.user_data, "AAAAAAAA"))
	testing.expect_value(t, loaded_seq(&store, "AAAAAAAA"), 1)
	testing.expect_value(t, writer_stop(&store), 0)
}

@(test)
an_op_appended_through_the_port_carries_the_time_it_was_given :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "appended-at")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	port := storage_port(&store)
	at := time.unix(123_456_789, 123)
	applied := core.Op_Applied{seq = 1, client_id = "client", op = core.Op{op_id = "op-1", type = .meta}}
	port.append_op(port.user_data, "AAAAAAAA", applied, at, core.Projection_Change{})

	testing.expect_value(t, len(store.writer.queue), 1)
	testing.expect_value(t, store.writer.queue[0].applied_at, at)
}

@(test)
a_chamber_that_lost_ops_stays_unwritten :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "behind")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	created_chamber_db(t, &store, "AAAAAAAA")
	port := storage_port(&store)

	commit_chamber_ops(&store, "AAAAAAAA", applied_at(1))
	testing.expect(t, !port.has_unwritten_ops(port.user_data, "AAAAAAAA"))

	testing.expect_value(t, commit_chamber_ops(&store, "AAAAAAAA", applied_at(1)), Chamber_Commit_Outcome.lost)
	testing.expect(t, port.has_unwritten_ops(port.user_data, "AAAAAAAA"))
}

@(test)
a_stored_batch_payload_holds_its_ops_with_their_effects_and_deleted_ids :: proc(t: ^testing.T) {
	effects := []core.Effect{{"scrap", core.Object_Patch{parent = "", x = 105, y = 106}}}
	ops := []core.Op{{type = .update, id = "a", kind = .note, patch = core.Object_Patch{x = 9}}, {type = .delete, id = "hall", effects = effects, deleted = []string{"scrap"}}}
	pending := pending_op_record("AAAAAAAA", core.Op_Applied{1, "client", core.Op{op_id = "b", type = .batch, ops = ops}, nil}, {}, {}, context.temp_allocator)

	testing.expect_value(t, pending.type, core.Op_Type.batch)
	testing.expect_value(t, pending.payload, `{"op_id":"b","type":"batch","ops":[{"type":"update","id":"a","kind":"note","patch":{"x":9}},{"type":"delete","id":"hall","effects":[{"id":"scrap","patch":{"parent":"","x":105,"y":106}}],"deleted":["scrap"]}]}`)
}

@(test)
a_stored_revert_payload_holds_its_seq_ops_and_restored_line_ends :: proc(t: ^testing.T) {
	ops := []core.Op{{type = .update, id = "a", kind = .note, patch = core.Object_Patch{x = 9}}, {type = .delete, id = "stool"}}
	effects := []core.Effect{{"rope", core.Line_Conversion{[]core.Line_End{core.Free_End{1, 2}, core.Attached_End{"gate"}}}}}
	revert := core.Op{op_id = "r", type = .revert, reverted_seq = 7, ops = ops}
	pending := pending_op_record("AAAAAAAA", core.Op_Applied{8, "client", revert, effects}, {}, {}, context.temp_allocator)

	testing.expect_value(t, pending.type, core.Op_Type.revert)
	testing.expect_value(t, pending.payload, `{"op_id":"r","type":"revert","seq":7,"effects":[{"id":"rope","points":[{"dx":1,"dy":2},{"object":"gate"}]}],"ops":[{"type":"update","id":"a","kind":"note","patch":{"x":9}},{"type":"delete","id":"stool"}]}`)
}
