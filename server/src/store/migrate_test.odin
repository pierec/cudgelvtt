package store

import "core:fmt"
import "core:os"
import "core:testing"
import "core:time"

import "../core"

// A database as MODEL_VERSION 9 left it: no `size` column and no total of the op log's bytes.
downgraded_to_model_version_9 :: proc(t: ^testing.T, db_path: cstring, location := #caller_location) {
	expect_raw_exec(t, db_path, "ALTER TABLE ops DROP COLUMN size", location)
	expect_raw_exec(t, db_path, "DELETE FROM meta WHERE key IN ('op_log_bytes', 'op_log_bytes_seq')", location)
	expect_raw_exec(t, db_path, "PRAGMA user_version = 9", location)
}

@(test)
a_model_version_9_database_is_migrated_by_its_first_write :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "migration")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()
	written := sized_ops(1, 19, 10_000, now)

	written_ops(t, db_path, written, NO_TRUNCATION, now)
	downgraded_to_model_version_9(t, db_path)

	testing.expect_value(t, written_ops(t, db_path, sized_ops(20, 20, 10_000, now), 100_000, now), 10)
	testing.expect_value(t, queried_int(t, db_path, "PRAGMA user_version"), 10)
	testing.expect_value(t, queried_int(t, db_path, "SELECT MIN(seq) FROM ops"), 11)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops WHERE size IS NULL"), 0)
	testing.expect_value(t, queried_int(t, db_path, "SELECT size FROM ops WHERE seq = 11"), op_log_bytes(written[10]))
	testing.expect_value(t, op_log_total(t, db_path), 100_000)
	testing.expect_value(t, op_log_total_seq(t, db_path), 20)

	chamber, outcome := loaded_chamber(&store, "AAAAAAAA")

	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, chamber.seq, 20)
}

@(test)
a_model_version_9_database_with_rows_of_every_size_is_measured_as_written :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "migration-measure")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()
	written := []Pending_Op{applied_op_record(1, "a-client-of-24-bytes-xyz", now), sized_op_record(2, 3_000, now), applied_op_record(3, "c", now)}
	written[0].payload = "{\"text\":\"Ωmega ✶\"}"
	written[1].type = .revert

	written_ops(t, db_path, written, NO_TRUNCATION, now)
	downgraded_to_model_version_9(t, db_path)
	written_ops(t, db_path, applied_seqs(4, 4, now), NO_TRUNCATION, now)

	for pending in written {
		testing.expect_value(t, queried_int(t, db_path, fmt.ctprintf("SELECT size FROM ops WHERE seq = %d", pending.seq)), op_log_bytes(pending))
	}
}

@(test)
an_upgrade_recounts_a_total_that_looks_current :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "migration-total")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	written_ops(t, db_path, sized_ops(1, 3, 10_000, now), NO_TRUNCATION, now)
	expect_raw_exec(t, db_path, "ALTER TABLE ops DROP COLUMN size")
	expect_raw_exec(t, db_path, "UPDATE meta SET value = 1 WHERE key = 'op_log_bytes'")
	expect_raw_exec(t, db_path, "PRAGMA user_version = 9")

	written_ops(t, db_path, sized_ops(4, 4, 10_000, now), NO_TRUNCATION, now)

	testing.expect_value(t, op_log_total(t, db_path), 40_000)
}

@(test)
a_failed_migration_leaves_the_database_at_model_version_9 :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "migration-failed")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()

	written_ops(t, db_path, applied_seqs(1, 2, now), NO_TRUNCATION, now)
	downgraded_to_model_version_9(t, db_path)

	write, _, _ := write_chamber_ops(string(db_path), "AAAAAAAA", applied_seqs(2, 2, now), NO_TRUNCATION, now)

	testing.expect_value(t, write, Ops_Write.permanent_failure)
	testing.expect_value(t, queried_int(t, db_path, "PRAGMA user_version"), 9)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM pragma_table_info('ops') WHERE name = 'size'"), 0)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM meta WHERE key = 'op_log_bytes'"), 0)
}

@(test)
a_database_from_a_newer_build_keeps_its_model_version :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "migration-newer")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	now := time.now()
	expect_raw_exec(t, db_path, fmt.ctprintf("PRAGMA user_version = %d", MODEL_VERSION + 1))

	written_ops(t, db_path, applied_seqs(1, 1, now), NO_TRUNCATION, now)

	testing.expect_value(t, queried_int(t, db_path, "PRAGMA user_version"), MODEL_VERSION + 1)
}
