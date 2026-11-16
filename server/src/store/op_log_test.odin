package store

import "core:c"
import "core:fmt"
import "core:os"
import "core:strings"
import "core:testing"
import "core:time"

import "../core"

LONG_AGO :: 1_000_000

applied_op_record :: proc(seq: i64, client_id: string, applied_at: time.Time) -> Pending_Op {
	op := core.Op{op_id = fmt.tprintf("op-%d", seq), type = .clear}

	return pending_op_record("AAAAAAAA", core.Op_Applied{seq, client_id, op, nil}, {cleared = true}, applied_at, context.temp_allocator)
}

applied_seqs :: proc(first: i64, last: i64, applied_at: time.Time) -> []Pending_Op {
	batch := make([]Pending_Op, last - first + 1, context.temp_allocator)
	for &pending, index in batch {
		pending = applied_op_record(first + i64(index), "client", applied_at)
	}

	return batch
}

written_ops :: proc(t: ^testing.T, db_path: cstring, batch: []Pending_Op, op_log_retain: int, now: time.Time, location := #caller_location) -> (truncated: int) {
	write: Ops_Write
	write, truncated, _ = write_chamber_ops(string(db_path), "AAAAAAAA", batch, op_log_retain, now)
	testing.expect_value(t, write, Ops_Write.written, loc = location)

	return
}

queried_int :: proc(t: ^testing.T, db_path: cstring, sql: cstring, location := #caller_location) -> i64 {
	db: rawptr
	defer sqlite3_close(db)
	testing.expect_value(t, sqlite3_open(db_path, &db), c.int(SQLITE_OK), loc = location)

	statement: rawptr
	defer sqlite3_finalize(statement)
	testing.expect_value(t, sqlite3_prepare_v2(db, sql, -1, &statement, nil), c.int(SQLITE_OK), loc = location)
	testing.expect_value(t, sqlite3_step(statement), c.int(SQLITE_ROW), loc = location)

	return sqlite3_column_int64(statement, 0)
}

file_bytes :: proc(t: ^testing.T, path: string, location := #caller_location) -> i64 {
	file, open_err := os.open(path)
	testing.expect_value(t, open_err, nil, loc = location)
	defer os.close(file)

	size, size_err := os.file_size(file)
	testing.expect_value(t, size_err, nil, loc = location)

	return size
}

loaded_applied_ops :: proc(store: ^Store, since: time.Time) -> ([]core.Applied_Op_Id, bool) {
	port := storage_port(store)

	return port.load_applied_ops(port.user_data, "AAAAAAAA", since, context.temp_allocator)
}

@(test)
the_recent_ops_applied_since_a_time_load_back_oldest_first :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "recent-ops")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	base := time.unix(LONG_AGO, 0)

	batch := []Pending_Op {
		applied_op_record(1, "client", time.time_add(base, 1000 * time.Millisecond)),
		applied_op_record(2, "client", time.time_add(base, 2001 * time.Millisecond)),
		applied_op_record(3, "other", time.time_add(base, 3002 * time.Millisecond)),
	}
	written_ops(t, db_path, batch, 100000, time.time_add(base, 4 * time.Second))

	applied, ok := loaded_applied_ops(&store, time.time_add(base, 1500 * time.Millisecond))

	testing.expect(t, ok)
	testing.expect_value(t, len(applied), 2)
	testing.expect_value(t, applied[0], core.Applied_Op_Id{"client", "op-2", 2, time.time_add(base, 2001 * time.Millisecond)})
	testing.expect_value(t, applied[1], core.Applied_Op_Id{"other", "op-3", 3, time.time_add(base, 3002 * time.Millisecond)})
}

@(test)
a_recent_op_loads_back_applied_no_earlier_than_it_was :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "recent-ops-rounded")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	base := time.unix(LONG_AGO, 0)
	applied := time.time_add(base, 1500 * time.Microsecond)

	written_ops(t, db_path, applied_seqs(1, 1, applied), 100000, applied)

	loaded, ok := loaded_applied_ops(&store, time.time_add(base, 2 * time.Millisecond))

	testing.expect(t, ok)
	testing.expect_value(t, len(loaded), 1)
	testing.expect_value(t, loaded[0].applied_at, time.time_add(base, 2 * time.Millisecond))
}

@(test)
a_write_prunes_the_recent_ops_older_than_their_lifetime :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "recent-ops-pruned")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	base := time.unix(LONG_AGO, 0)
	later := time.time_add(base, core.RECENT_OP_LIFETIME + time.Millisecond)

	written_ops(t, db_path, applied_seqs(1, 2, base), 100000, base)
	written_ops(t, db_path, applied_seqs(3, 3, later), 100000, later)

	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM recent_ops"), 1)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops"), 3)

	applied, ok := loaded_applied_ops(&store, {})

	testing.expect(t, ok)
	testing.expect_value(t, len(applied), 1)
	testing.expect_value(t, applied[0].seq, 3)
}

@(test)
a_write_keeps_the_recent_ops_within_their_lifetime :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "recent-ops-kept")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	base := time.unix(LONG_AGO, 0)
	later := time.time_add(base, core.RECENT_OP_LIFETIME)

	written_ops(t, db_path, applied_seqs(1, 1, base), 100000, base)
	written_ops(t, db_path, applied_seqs(2, 2, later), 100000, later)

	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM recent_ops"), 2)
}

@(test)
the_recent_ops_load_back_whatever_the_op_log_holds :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "recent-ops-op-log")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	base := time.unix(LONG_AGO, 0)

	written_ops(t, db_path, applied_seqs(1, 3, base), 100000, base)
	expect_raw_exec(t, db_path, "DELETE FROM ops")

	applied, ok := loaded_applied_ops(&store, base)

	testing.expect(t, ok)
	testing.expect_value(t, len(applied), 3)
	testing.expect_value(t, applied[2], core.Applied_Op_Id{"client", "op-3", 3, base})
}

@(test)
a_database_without_recent_ops_fails_to_load_them :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "recent-ops-absent")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	expect_raw_exec(t, db_path, "DROP TABLE recent_ops")

	_, ok := loaded_applied_ops(&store, {})

	testing.expect(t, !ok)
}

@(test)
truncation_is_due_once_an_op_lies_a_slack_past_the_retained_ops :: proc(t: ^testing.T) {
	testing.expect(t, !op_log_truncation_due(1, 69, 5))
	testing.expect(t, op_log_truncation_due(1, 70, 5))
	testing.expect(t, !op_log_truncation_due(1, 64, 0))
	testing.expect(t, op_log_truncation_due(1, 65, 0))
	testing.expect(t, !op_log_truncation_due(1, 1100, 1000))
	testing.expect(t, op_log_truncation_due(1, 1101, 1000))
	testing.expect(t, !op_log_truncation_due(1, 110_000, 100_000))
	testing.expect(t, op_log_truncation_due(1, 110_001, 100_000))
	testing.expect(t, !op_log_truncation_due(100, 100, 0))
}

@(test)
an_op_log_within_the_slack_is_not_truncated :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "truncation-slack")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	testing.expect_value(t, written_ops(t, db_path, applied_seqs(1, 69, now), 5, now), 0)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops"), 69)
}

@(test)
truncation_keeps_the_newest_op_log_retain_ops :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "truncation-retain")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	written_ops(t, db_path, applied_seqs(1, 69, now), 5, now)

	testing.expect_value(t, written_ops(t, db_path, applied_seqs(70, 70, now), 5, now), 65)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops"), 5)
	testing.expect_value(t, queried_int(t, db_path, "SELECT MIN(seq) FROM ops"), 66)
	testing.expect_value(t, written_ops(t, db_path, applied_seqs(71, 71, now), 5, now), 0)
}

@(test)
a_zero_op_log_retain_empties_the_op_log :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "truncation-zero")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	testing.expect_value(t, written_ops(t, db_path, applied_seqs(1, 64, now), 0, now), 0)
	testing.expect_value(t, written_ops(t, db_path, applied_seqs(65, 65, now), 0, now), 65)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops"), 0)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM recent_ops"), 65)
}

@(test)
a_load_continues_the_seq_after_the_op_log_is_truncated_empty :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "truncation-seq")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	written_ops(t, db_path, applied_seqs(1, 65, now), 0, now)

	chamber, outcome := loaded_chamber(&store, "AAAAAAAA")

	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, chamber.seq, 65)

	testing.expect_value(t, written_ops(t, db_path, applied_seqs(66, 66, now), 0, now), 0)
	testing.expect_value(t, loaded_seq(&store, "AAAAAAAA"), 66)
}

@(test)
a_truncation_is_logged_before_its_write :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "truncation-logged")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	created_chamber_db(t, &store, "AAAAAAAA")
	store.writer.op_log_retain = 5

	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	below_slack := commit_chamber_ops(&store, "AAAAAAAA", applied_seqs(1, 69, time.now()))
	lines_below_slack := len(logged.lines)
	past_slack := commit_chamber_ops(&store, "AAAAAAAA", applied_seqs(70, 70, time.now()))

	context.logger = runner_logger
	testing.expect_value(t, below_slack, Chamber_Commit_Outcome.settled)
	testing.expect_value(t, past_slack, Chamber_Commit_Outcome.settled)
	testing.expect_value(t, lines_below_slack, 1)
	testing.expect_value(t, logged.lines[0], "debug event=chamber_flushed id=AAAAAAAA seq=69")
	testing.expect_value(t, len(logged.lines), 3)
	testing.expect_value(t, logged.lines[1], "debug event=op_log_truncated id=AAAAAAAA count=65")
	testing.expect_value(t, logged.lines[2], "debug event=chamber_flushed id=AAAAAAAA seq=70")
}

@(test)
a_created_database_vacuums_incrementally :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "auto-vacuum")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")

	testing.expect_value(t, queried_int(t, db_path, "PRAGMA auto_vacuum"), 2)
}

@(test)
a_truncation_gives_freed_pages_back_to_the_file_system :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "truncation-shrink")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()
	padding := strings.repeat("x", 2000, context.temp_allocator)

	batch := applied_seqs(1, 1000, now)
	for &pending in batch {
		pending.payload = padding
	}

	written_ops(t, db_path, batch, 100000, now)
	grown := file_bytes(t, string(db_path))

	testing.expect_value(t, written_ops(t, db_path, applied_seqs(1001, 1001, now), 0, now), 1001)

	testing.expect(t, queried_int(t, db_path, "PRAGMA freelist_count") <= 1)
	testing.expectf(t, file_bytes(t, string(db_path)) < grown / 4, "file of %d bytes did not shrink", grown)
}
