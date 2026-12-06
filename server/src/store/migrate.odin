package store

import "core:c"

// One statement that brings a database below `version` up to it.
@(private = "file")
Upgrade_Step :: struct {
	version: i64,
	sql:     cstring,
}

// Model version 10 records each op's size in the op log (ADR 0072). Rows already there have none,
// and the op log's total is dropped, so the write that upgrades recounts it and measures them.
@(private = "file")
UPGRADE_STEPS := [?]Upgrade_Step {
	{10, "ALTER TABLE ops ADD COLUMN size INTEGER"},
	{10, "DELETE FROM meta WHERE key IN ('op_log_bytes', 'op_log_bytes_seq')"},
}

// Brings a database that an older build wrote up to MODEL_VERSION within the caller's transaction, so
// it stays as it was unless that write commits. A database from a newer build is left alone, and a v8
// one still fails on its missing `recent_ops` (ADR 0042).
@(private)
upgrade_chamber_db :: proc(db: rawptr) -> Ops_Write {
	version, read := read_model_version(db)
	if read != SQLITE_OK {
		return ops_write_failure(read)
	}

	if version >= MODEL_VERSION {
		return .written
	}

	for step in UPGRADE_STEPS {
		if version >= step.version {
			continue
		}

		if write := exec_write(db, step.sql); write != .written {
			return write
		}
	}

	return exec_write(db, model_version_pragma())
}

@(private = "file")
read_model_version :: proc(db: rawptr) -> (version: i64, result: c.int) {
	statement: rawptr
	defer sqlite3_finalize(statement)

	if result = sqlite3_prepare_v2(db, "PRAGMA user_version", -1, &statement, nil); result != SQLITE_OK {
		return
	}

	if stepped := sqlite3_step(statement); stepped != SQLITE_ROW {
		return 0, stepped
	}

	return sqlite3_column_int64(statement, 0), SQLITE_OK
}
