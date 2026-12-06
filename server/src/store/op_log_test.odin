package store

import "core:c"
import "core:fmt"
import "core:os"
import "core:strings"
import "core:testing"
import "core:time"

import "../core"

LONG_AGO :: 1_000_000
NO_TRUNCATION :: 1 << 40

applied_op_record :: proc(seq: i64, client_id: string, applied_at: time.Time) -> Pending_Op {
	op := core.Op{op_id = fmt.tprintf("op-%d", seq), type = .meta}

	return pending_op_record("AAAAAAAA", core.Op_Applied{seq, client_id, op, nil}, {}, applied_at, context.temp_allocator)
}

applied_seqs :: proc(first: i64, last: i64, applied_at: time.Time) -> []Pending_Op {
	batch := make([]Pending_Op, last - first + 1, context.temp_allocator)
	for &pending, index in batch {
		pending = applied_op_record(first + i64(index), "client", applied_at)
	}

	return batch
}

// An op that counts exactly `bytes` in the op log ([PER-4e]), its payload padded to fit.
sized_op_record :: proc(seq: i64, bytes: i64, applied_at: time.Time) -> Pending_Op {
	pending := applied_op_record(seq, "client", applied_at)
	pending.payload = ""
	pending.payload = strings.repeat("x", int(bytes - op_log_bytes(pending)), context.temp_allocator)

	return pending
}

sized_ops :: proc(first: i64, last: i64, bytes: i64, applied_at: time.Time) -> []Pending_Op {
	batch := make([]Pending_Op, last - first + 1, context.temp_allocator)
	for &pending, index in batch {
		pending = sized_op_record(first + i64(index), bytes, applied_at)
	}

	return batch
}

written_ops :: proc(t: ^testing.T, db_path: cstring, batch: []Pending_Op, op_log_retain_bytes: int, now: time.Time, location := #caller_location) -> (truncated: int) {
	write: Ops_Write
	write, truncated, _ = write_chamber_ops(string(db_path), "AAAAAAAA", batch, op_log_retain_bytes, now)
	testing.expect_value(t, write, Ops_Write.written, loc = location)

	return
}

// What a build before ADR 0072 writes: an op without a size, and the seq without the op log's total.
older_build_writes :: proc(t: ^testing.T, db_path: cstring, pending: Pending_Op, location := #caller_location) {
	insert := "INSERT INTO ops (seq, op_id, client_id, type, payload, ts) VALUES (%d, '%s', '%s', '%v', '%s', 0)"
	expect_raw_exec(t, db_path, fmt.ctprintf(insert, pending.seq, pending.op_id, pending.client_id, pending.type, pending.payload), location)
	expect_raw_exec(t, db_path, fmt.ctprintf("UPDATE meta SET value = %d WHERE key = 'seq'", pending.seq), location)
}

op_log_total :: proc(t: ^testing.T, db_path: cstring, location := #caller_location) -> i64 {
	return queried_int(t, db_path, "SELECT value FROM meta WHERE key = 'op_log_bytes'", location)
}

op_log_total_seq :: proc(t: ^testing.T, db_path: cstring, location := #caller_location) -> i64 {
	return queried_int(t, db_path, "SELECT value FROM meta WHERE key = 'op_log_bytes_seq'", location)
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
	written_ops(t, db_path, batch, NO_TRUNCATION, time.time_add(base, 4 * time.Second))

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

	written_ops(t, db_path, applied_seqs(1, 1, applied), NO_TRUNCATION, applied)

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

	written_ops(t, db_path, applied_seqs(1, 2, base), NO_TRUNCATION, base)
	written_ops(t, db_path, applied_seqs(3, 3, later), NO_TRUNCATION, later)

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

	written_ops(t, db_path, applied_seqs(1, 1, base), NO_TRUNCATION, base)
	written_ops(t, db_path, applied_seqs(2, 2, later), NO_TRUNCATION, later)

	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM recent_ops"), 2)
}

@(test)
the_recent_ops_load_back_whatever_the_op_log_holds :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "recent-ops-op-log")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	base := time.unix(LONG_AGO, 0)

	written_ops(t, db_path, applied_seqs(1, 3, base), NO_TRUNCATION, base)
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
an_ops_bytes_count_each_field_the_op_log_records :: proc(t: ^testing.T) {
	pending := applied_op_record(7, "client", time.now())
	pending.type = .batch
	pending.payload = "Ωmega"

	testing.expect_value(t, op_log_bytes(pending), i64(len("op-7") + len("client") + len("batch") + len("Ωmega") + 8 + 8))
}

@(test)
a_written_op_stores_its_bytes_as_a_row_measures_them :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "op-size")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()
	pending := applied_op_record(1, "a-client-of-24-bytes-xyz", now)
	pending.payload = "{\"text\":\"Ωmega ✶\"}"

	written_ops(t, db_path, []Pending_Op{pending}, NO_TRUNCATION, now)

	testing.expect_value(t, queried_int(t, db_path, "SELECT size FROM ops WHERE seq = 1"), op_log_bytes(pending))
	testing.expect_value(t, queried_int(t, db_path, "SELECT " + MEASURED_OP_SIZE + " FROM ops WHERE seq = 1"), op_log_bytes(pending))
	testing.expect_value(t, op_log_total(t, db_path), op_log_bytes(pending))
	testing.expect_value(t, op_log_total_seq(t, db_path), 1)
}

@(test)
truncation_is_due_past_the_budget_and_its_slack :: proc(t: ^testing.T) {
	testing.expect(t, !op_log_truncation_due(65_536, 0))
	testing.expect(t, op_log_truncation_due(65_537, 0))
	testing.expect(t, !op_log_truncation_due(110_536, 45_000))
	testing.expect(t, op_log_truncation_due(110_537, 45_000))
	testing.expect(t, !op_log_truncation_due(720_896, 655_360))
	testing.expect(t, op_log_truncation_due(720_897, 655_360))
	testing.expect(t, !op_log_truncation_due(1_100_000, 1_000_000))
	testing.expect(t, op_log_truncation_due(1_100_001, 1_000_000))
	testing.expect(t, !op_log_truncation_due(73_819_750, 67_108_864))
	testing.expect(t, op_log_truncation_due(73_819_751, 67_108_864))
}

@(test)
an_op_log_within_the_slack_is_not_truncated :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "truncation-slack")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	testing.expect_value(t, written_ops(t, db_path, sized_ops(1, 16, 10_000, now), 100_000, now), 0)
	testing.expect_value(t, written_ops(t, db_path, sized_ops(17, 17, 5_536, now), 100_000, now), 0)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops"), 17)
	testing.expect_value(t, op_log_total(t, db_path), 165_536)
}

@(test)
truncation_removes_the_oldest_ops_until_the_rest_fit_the_budget :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "truncation-budget")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	written_ops(t, db_path, sized_ops(1, 16, 10_000, now), 100_000, now)

	testing.expect_value(t, written_ops(t, db_path, sized_ops(17, 17, 10_000, now), 100_000, now), 7)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops"), 10)
	testing.expect_value(t, queried_int(t, db_path, "SELECT MIN(seq) FROM ops"), 8)
	testing.expect_value(t, op_log_total(t, db_path), 100_000)
	testing.expect_value(t, op_log_total_seq(t, db_path), 17)
	testing.expect_value(t, written_ops(t, db_path, sized_ops(18, 18, 10_000, now), 100_000, now), 0)
}

@(test)
a_batch_of_many_ops_is_truncated_once_after_its_last_op :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "truncation-batch")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	testing.expect_value(t, written_ops(t, db_path, sized_ops(1, 20, 10_000, now), 100_000, now), 10)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops"), 10)
	testing.expect_value(t, queried_int(t, db_path, "SELECT MIN(seq) FROM ops"), 11)
}

@(test)
the_slack_of_a_large_budget_is_a_tenth_of_it :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "truncation-tenth")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	testing.expect_value(t, written_ops(t, db_path, sized_ops(1, 110, 10_000, now), 1_000_000, now), 0)
	testing.expect_value(t, written_ops(t, db_path, sized_ops(111, 111, 10_000, now), 1_000_000, now), 11)
	testing.expect_value(t, op_log_total(t, db_path), 1_000_000)
}

@(test)
a_truncation_removes_an_op_larger_than_the_budget :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "truncation-oversize")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	testing.expect_value(t, written_ops(t, db_path, sized_ops(1, 2, 20_000, now), 45_000, now), 0)
	testing.expect_value(t, written_ops(t, db_path, sized_ops(3, 3, 120_000, now), 45_000, now), 3)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops"), 0)
	testing.expect_value(t, op_log_total(t, db_path), 0)
}

@(test)
a_zero_budget_empties_the_op_log :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "truncation-zero")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	testing.expect_value(t, written_ops(t, db_path, sized_ops(1, 6, 10_000, now), 0, now), 0)
	testing.expect_value(t, written_ops(t, db_path, sized_ops(7, 7, 10_000, now), 0, now), 7)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops"), 0)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM recent_ops"), 7)
	testing.expect_value(t, op_log_total(t, db_path), 0)
}

@(test)
a_load_continues_the_seq_after_the_op_log_is_truncated_empty :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "truncation-seq")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	testing.expect_value(t, written_ops(t, db_path, sized_ops(1, 7, 10_000, now), 0, now), 7)

	chamber, outcome := loaded_chamber(&store, "AAAAAAAA")

	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, chamber.seq, 7)

	testing.expect_value(t, written_ops(t, db_path, applied_seqs(8, 8, now), 0, now), 0)
	testing.expect_value(t, loaded_seq(&store, "AAAAAAAA"), 8)
}

@(test)
a_write_adds_to_a_current_total_without_counting_the_op_log :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "total-trusted")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	written_ops(t, db_path, sized_ops(1, 3, 10_000, now), NO_TRUNCATION, now)
	expect_raw_exec(t, db_path, "UPDATE meta SET value = 12345 WHERE key = 'op_log_bytes'")
	written_ops(t, db_path, sized_ops(4, 4, 10_000, now), NO_TRUNCATION, now)

	testing.expect_value(t, op_log_total(t, db_path), 22_345)
}

@(test)
a_missing_total_is_recounted :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "total-missing")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	written_ops(t, db_path, sized_ops(1, 3, 10_000, now), NO_TRUNCATION, now)
	expect_raw_exec(t, db_path, "DELETE FROM meta WHERE key = 'op_log_bytes'")
	written_ops(t, db_path, sized_ops(4, 4, 10_000, now), NO_TRUNCATION, now)

	testing.expect_value(t, op_log_total(t, db_path), 40_000)
	testing.expect_value(t, op_log_total_seq(t, db_path), 4)
}

@(test)
an_upgrade_after_a_downgrade_recounts_the_op_log :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "total-stale")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	written_ops(t, db_path, sized_ops(1, 5, 10_000, now), NO_TRUNCATION, now)
	older_build_writes(t, db_path, sized_op_record(6, 7_000, now))
	expect_raw_exec(t, db_path, "DELETE FROM ops WHERE seq <= 3")

	testing.expect_value(t, written_ops(t, db_path, sized_ops(7, 7, 10_000, now), NO_TRUNCATION, now), 0)
	testing.expect_value(t, op_log_total(t, db_path), 37_000)
	testing.expect_value(t, op_log_total_seq(t, db_path), 7)
	testing.expect_value(t, queried_int(t, db_path, "SELECT size FROM ops WHERE seq = 6"), 7_000)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops WHERE size IS NULL"), 0)
}

@(test)
a_recount_truncates_an_op_log_past_the_budget_and_slack :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "total-recount-truncates")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	written_ops(t, db_path, sized_ops(1, 1, 10_000, now), 100_000, now)
	for seq in i64(2) ..= 19 {
		older_build_writes(t, db_path, sized_op_record(seq, 10_000, now))
	}

	testing.expect_value(t, written_ops(t, db_path, sized_ops(20, 20, 10_000, now), 100_000, now), 10)
	testing.expect_value(t, queried_int(t, db_path, "SELECT MIN(seq) FROM ops"), 11)
	testing.expect_value(t, queried_int(t, db_path, "SELECT SUM(size) FROM ops"), 100_000)
	testing.expect_value(t, op_log_total(t, db_path), 100_000)
}

@(test)
a_recount_within_the_slack_keeps_every_op :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "total-recount-slack")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	for seq in i64(1) ..= 15 {
		older_build_writes(t, db_path, sized_op_record(seq, 10_000, now))
	}

	testing.expect_value(t, written_ops(t, db_path, sized_ops(16, 16, 10_000, now), 100_000, now), 0)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops"), 16)
	testing.expect_value(t, op_log_total(t, db_path), 160_000)
}

@(test)
a_truncation_is_logged_before_its_write :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "truncation-logged")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	created_chamber_db(t, &store, "AAAAAAAA")
	store.writer.op_log_retain_bytes = 0

	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	below_slack := commit_chamber_ops(&store, "AAAAAAAA", sized_ops(1, 6, 10_000, time.now()))
	lines_below_slack := len(logged.lines)
	past_slack := commit_chamber_ops(&store, "AAAAAAAA", sized_ops(7, 7, 10_000, time.now()))

	context.logger = runner_logger
	testing.expect_value(t, below_slack, Chamber_Commit_Outcome.settled)
	testing.expect_value(t, past_slack, Chamber_Commit_Outcome.settled)
	testing.expect_value(t, lines_below_slack, 1)
	testing.expect_value(t, logged.lines[0], "debug event=chamber_flushed id=AAAAAAAA seq=6")
	testing.expect_value(t, len(logged.lines), 3)
	testing.expect_value(t, logged.lines[1], "debug event=op_log_truncated id=AAAAAAAA count=7")
	testing.expect_value(t, logged.lines[2], "debug event=chamber_flushed id=AAAAAAAA seq=7")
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

	written_ops(t, db_path, sized_ops(1, 1000, 2_000, now), NO_TRUNCATION, now)
	grown := file_bytes(t, string(db_path))

	testing.expect_value(t, written_ops(t, db_path, applied_seqs(1001, 1001, now), 0, now), 1001)

	testing.expect(t, queried_int(t, db_path, "PRAGMA freelist_count") <= 1)
	testing.expectf(t, file_bytes(t, string(db_path)) < grown / 4, "file of %d bytes did not shrink", grown)
}
