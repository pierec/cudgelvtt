package store

import "base:runtime"
import "core:c"
import "core:encoding/json"
import "core:fmt"
import "core:strings"

import "../core"

foreign import sqlite "../../out/libsqlite3.a"

SQLITE_OK :: 0
SQLITE_PERM :: 3
SQLITE_BUSY :: 5
SQLITE_LOCKED :: 6
SQLITE_NOMEM :: 7
SQLITE_READONLY :: 8
SQLITE_INTERRUPT :: 9
SQLITE_IOERR :: 10
SQLITE_FULL :: 13
SQLITE_CANTOPEN :: 14
SQLITE_PROTOCOL :: 15
SQLITE_SCHEMA :: 17
SQLITE_ROW :: 100
SQLITE_DONE :: 101
SQLITE_OPEN_READONLY :: 0x00000001
SQLITE_OPEN_READWRITE :: 0x00000002
SQLITE_PRIMARY_RESULT_MASK :: 0xff

MODEL_VERSION :: 3
SELECT_MODEL_VERSION :: "PRAGMA user_version"
CREATE_OPS_TABLE :: "CREATE TABLE ops (seq INTEGER PRIMARY KEY, op_id TEXT NOT NULL, client_id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL, ts INTEGER NOT NULL)"
CREATE_META_TABLE :: "CREATE TABLE meta (key TEXT PRIMARY KEY NOT NULL, value NOT NULL) WITHOUT ROWID"
INSERT_META :: "INSERT INTO meta (key, value) VALUES (?1, ?2)"
SELECT_META :: "SELECT key, value FROM meta"
SELECT_LATEST_SEQ :: "SELECT COALESCE(MAX(seq), 0) FROM ops"
INSERT_OP :: "INSERT INTO ops (seq, op_id, client_id, type, payload, ts) VALUES (?1, ?2, ?3, ?4, ?5, ?6)"
UPDATE_META_NAME :: "UPDATE meta SET value = ?1 WHERE key = 'name'"
BUSY_TIMEOUT_MS :: 1000

@(default_calling_convention = "c")
foreign sqlite {
	sqlite3_open :: proc(path: cstring, db: ^rawptr) -> c.int ---
	sqlite3_open_v2 :: proc(path: cstring, db: ^rawptr, flags: c.int, vfs: cstring) -> c.int ---
	sqlite3_close :: proc(db: rawptr) -> c.int ---
	sqlite3_errmsg :: proc(db: rawptr) -> cstring ---
	sqlite3_get_autocommit :: proc(db: rawptr) -> c.int ---
	sqlite3_exec :: proc(db: rawptr, sql: cstring, callback: rawptr, argument: rawptr, error: ^cstring) -> c.int ---
	sqlite3_prepare_v2 :: proc(db: rawptr, sql: cstring, length: c.int, statement: ^rawptr, tail: ^cstring) -> c.int ---
	sqlite3_bind_text :: proc(statement: rawptr, index: c.int, text: [^]byte, length: c.int, destructor: rawptr) -> c.int ---
	sqlite3_bind_blob :: proc(statement: rawptr, index: c.int, blob: [^]byte, length: c.int, destructor: rawptr) -> c.int ---
	sqlite3_bind_double :: proc(statement: rawptr, index: c.int, value: f64) -> c.int ---
	sqlite3_bind_int64 :: proc(statement: rawptr, index: c.int, value: i64) -> c.int ---
	sqlite3_busy_timeout :: proc(db: rawptr, milliseconds: c.int) -> c.int ---
	sqlite3_reset :: proc(statement: rawptr) -> c.int ---
	sqlite3_step :: proc(statement: rawptr) -> c.int ---
	sqlite3_finalize :: proc(statement: rawptr) -> c.int ---
	sqlite3_column_text :: proc(statement: rawptr, column: c.int) -> [^]byte ---
	sqlite3_column_blob :: proc(statement: rawptr, column: c.int) -> [^]byte ---
	sqlite3_column_bytes :: proc(statement: rawptr, column: c.int) -> c.int ---
	sqlite3_column_double :: proc(statement: rawptr, column: c.int) -> f64 ---
	sqlite3_column_int64 :: proc(statement: rawptr, column: c.int) -> i64 ---
}

Ops_Write :: enum {
	written,
	transient_failure,
	permanent_failure,
}

@(private = "file")
Meta_Key :: enum {
	name,
	grid_period,
	obol_hash,
	salt,
}

@(private = "file")
Meta_Value :: union {
	string,
	f64,
	[]byte,
}

write_chamber_db :: proc(path: string, chamber: core.Stored_Chamber) -> bool {
	db: rawptr
	defer sqlite3_close(db)

	if sqlite3_open(strings.clone_to_cstring(path, context.temp_allocator), &db) != SQLITE_OK {
		return false
	}

	salt, obol_hash := chamber.salt, chamber.obol_hash

	exec(db, "PRAGMA journal_mode = WAL") or_return
	exec(db, "BEGIN IMMEDIATE") or_return
	exec(db, CREATE_META_TABLE) or_return
	exec(db, CREATE_OPS_TABLE) or_return
	insert_meta(db, "name", chamber.meta.name) or_return
	insert_meta(db, "grid_period", chamber.meta.grid_period) or_return
	insert_meta(db, "obol_hash", obol_hash[:]) or_return
	insert_meta(db, "salt", salt[:]) or_return
	exec(db, fmt.ctprintf("PRAGMA user_version = %d", MODEL_VERSION)) or_return
	exec(db, "COMMIT") or_return

	return true
}

read_chamber_db :: proc(path: string, chamber: ^core.Stored_Chamber, allocator: runtime.Allocator) -> (ok: bool) {
	db: rawptr
	defer sqlite3_close(db)

	if sqlite3_open_v2(strings.clone_to_cstring(path, context.temp_allocator), &db, SQLITE_OPEN_READONLY, nil) != SQLITE_OK {
		return false
	}

	if !model_version_current(db, path) {
		return false
	}

	statement: rawptr
	defer sqlite3_finalize(statement)

	if sqlite3_prepare_v2(db, SELECT_META, -1, &statement, nil) != SQLITE_OK {
		return false
	}

	found: bit_set[Meta_Key]

	for {
		step := sqlite3_step(statement)
		if step == SQLITE_DONE {
			break
		}
		if step != SQLITE_ROW {
			return false
		}

		switch column_string(statement, 0) {
		case "name":
			chamber.meta.name = strings.clone(column_string(statement, 1), allocator)
			found += {.name}

		case "grid_period":
			chamber.meta.grid_period = sqlite3_column_double(statement, 1)
			found += {.grid_period}

		case "obol_hash":
			column_blob_into(statement, 1, chamber.obol_hash[:]) or_return
			found += {.obol_hash}

		case "salt":
			column_blob_into(statement, 1, chamber.salt[:]) or_return
			found += {.salt}
		}
	}

	if found != (~bit_set[Meta_Key]{}) {
		return false
	}

	return read_latest_seq(db, &chamber.seq)
}

write_chamber_ops :: proc(path: string, chamber_id: string, batch: []core.Op_Applied, ts: []i64) -> (write: Ops_Write) {
	db: rawptr
	defer sqlite3_close(db)

	opened := sqlite3_open_v2(strings.clone_to_cstring(path, context.temp_allocator), &db, SQLITE_OPEN_READWRITE, nil)
	if opened == SQLITE_OK {
		sqlite3_busy_timeout(db, BUSY_TIMEOUT_MS)
		write = write_ops_transaction(db, batch, ts)
	} else {
		write = ops_write_failure(opened)
	}

	if write == .written {
		return
	}

	fmt.eprintfln("event=chamber_flush_failed id=%s count=%d reason=%q transient=%v", loggable_chamber_id(chamber_id), len(batch), sqlite3_errmsg(db), write == .transient_failure)

	if db != nil && sqlite3_get_autocommit(db) == 0 {
		exec(db, "ROLLBACK")
	}

	return
}

// Busy, locked, I/O, and similar failures come from the environment and may clear;
// any other failure is in the batch or the database itself, so retrying cannot fix it.
@(private)
ops_write_failure :: proc(result: c.int) -> Ops_Write {
	switch result & SQLITE_PRIMARY_RESULT_MASK {
	case SQLITE_PERM, SQLITE_BUSY, SQLITE_LOCKED, SQLITE_NOMEM, SQLITE_READONLY, SQLITE_INTERRUPT, SQLITE_IOERR, SQLITE_FULL, SQLITE_CANTOPEN, SQLITE_PROTOCOL, SQLITE_SCHEMA:
		return .transient_failure
	}

	return .permanent_failure
}

@(private = "file")
write_ops_transaction :: proc(db: rawptr, batch: []core.Op_Applied, ts: []i64) -> Ops_Write {
	if write := exec_write(db, "PRAGMA synchronous = NORMAL"); write != .written {
		return write
	}

	if write := exec_write(db, "BEGIN IMMEDIATE"); write != .written {
		return write
	}

	insert: rawptr
	defer sqlite3_finalize(insert)
	if prepared := sqlite3_prepare_v2(db, INSERT_OP, -1, &insert, nil); prepared != SQLITE_OK {
		return ops_write_failure(prepared)
	}

	rename: rawptr
	defer sqlite3_finalize(rename)
	if prepared := sqlite3_prepare_v2(db, UPDATE_META_NAME, -1, &rename, nil); prepared != SQLITE_OK {
		return ops_write_failure(prepared)
	}

	for applied, index in batch {
		if write := write_op(insert, rename, applied, ts[index]); write != .written {
			return write
		}
	}

	return exec_write(db, "COMMIT")
}

@(private = "file")
exec_write :: proc(db: rawptr, sql: cstring) -> Ops_Write {
	result := sqlite3_exec(db, sql, nil, nil, nil)
	if result != SQLITE_OK {
		return ops_write_failure(result)
	}

	return .written
}

@(private = "file")
write_op :: proc(insert: rawptr, rename: rawptr, applied: core.Op_Applied, ts: i64) -> Ops_Write {
	payload, marshal_err := json.marshal(applied.op, {use_enum_names = true}, context.temp_allocator)
	if marshal_err != nil {
		return .permanent_failure
	}

	sqlite3_reset(insert)
	sqlite3_bind_int64(insert, 1, applied.seq)
	bind_text(insert, 2, applied.op.op_id)
	bind_text(insert, 3, applied.client_id)
	bind_text(insert, 4, fmt.tprint(applied.op.type))
	bind_text(insert, 5, string(payload))
	sqlite3_bind_int64(insert, 6, ts)
	if inserted := sqlite3_step(insert); inserted != SQLITE_DONE {
		return ops_write_failure(inserted)
	}

	sqlite3_reset(rename)
	bind_text(rename, 1, applied.op.patch.name)
	if renamed := sqlite3_step(rename); renamed != SQLITE_DONE {
		return ops_write_failure(renamed)
	}

	return .written
}

@(private = "file")
bind_text :: proc(statement: rawptr, index: c.int, text: string) {
	sqlite3_bind_text(statement, index, raw_data(text), c.int(len(text)), nil)
}

// Dev databases are disposable, so another model version is refused rather than migrated.
@(private = "file")
model_version_current :: proc(db: rawptr, path: string) -> bool {
	statement: rawptr
	defer sqlite3_finalize(statement)

	if sqlite3_prepare_v2(db, SELECT_MODEL_VERSION, -1, &statement, nil) != SQLITE_OK || sqlite3_step(statement) != SQLITE_ROW {
		return false
	}

	version := sqlite3_column_int64(statement, 0)
	if version != MODEL_VERSION {
		fmt.eprintfln("event=chamber_load_failed path=%q reason=model_version found=%d expected=%d", path, version, MODEL_VERSION)
		return false
	}

	return true
}

@(private = "file")
read_latest_seq :: proc(db: rawptr, seq: ^i64) -> bool {
	statement: rawptr
	defer sqlite3_finalize(statement)

	if sqlite3_prepare_v2(db, SELECT_LATEST_SEQ, -1, &statement, nil) != SQLITE_OK {
		return false
	}

	if sqlite3_step(statement) != SQLITE_ROW {
		return false
	}

	seq^ = sqlite3_column_int64(statement, 0)

	return true
}

@(private = "file")
column_string :: proc(statement: rawptr, column: c.int) -> string {
	text := sqlite3_column_text(statement, column)
	return string(text[:sqlite3_column_bytes(statement, column)])
}

@(private = "file")
column_blob_into :: proc(statement: rawptr, column: c.int, target: []byte) -> bool {
	blob := sqlite3_column_blob(statement, column)
	length := int(sqlite3_column_bytes(statement, column))

	if blob == nil || length != len(target) {
		return false
	}

	copy(target, blob[:length])

	return true
}

@(private = "file")
exec :: proc(db: rawptr, sql: cstring) -> bool {
	return sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK
}

@(private = "file")
insert_meta :: proc(db: rawptr, key: string, value: Meta_Value) -> bool {
	statement: rawptr
	defer sqlite3_finalize(statement)

	if sqlite3_prepare_v2(db, INSERT_META, -1, &statement, nil) != SQLITE_OK {
		return false
	}

	if sqlite3_bind_text(statement, 1, raw_data(key), c.int(len(key)), nil) != SQLITE_OK {
		return false
	}

	bound: c.int

	switch typed in value {
	case string:
		bound = sqlite3_bind_text(statement, 2, raw_data(typed), c.int(len(typed)), nil)
	case f64:
		bound = sqlite3_bind_double(statement, 2, typed)
	case []byte:
		bound = sqlite3_bind_blob(statement, 2, raw_data(typed), c.int(len(typed)), nil)
	}

	return bound == SQLITE_OK && sqlite3_step(statement) == SQLITE_DONE
}
