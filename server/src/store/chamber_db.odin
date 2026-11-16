package store

import "base:runtime"
import "core:c"
import "core:fmt"
import "core:slice"
import "core:strings"
import "core:time"

import "../core"
import "../logfmt"

foreign import sqlite "../../../out/libsqlite3.a"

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

MODEL_VERSION :: 8
CREATE_OPS_TABLE :: "CREATE TABLE ops (seq INTEGER PRIMARY KEY, op_id TEXT NOT NULL, client_id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL, ts INTEGER NOT NULL)"
CREATE_OBJECTS_TABLE :: "CREATE TABLE objects (id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, parent TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL, rot REAL NOT NULL, z INTEGER NOT NULL, props TEXT NOT NULL) WITHOUT ROWID"
CREATE_META_TABLE :: "CREATE TABLE meta (key TEXT PRIMARY KEY NOT NULL, value NOT NULL) WITHOUT ROWID"
INSERT_META :: "INSERT INTO meta (key, value) VALUES (?1, ?2)"
SELECT_META :: "SELECT key, value FROM meta"
SELECT_OBJECTS :: "SELECT id, kind, parent, x, y, w, h, rot, z, props FROM objects"
SELECT_LATEST_OPS :: "SELECT client_id, op_id, seq, ts FROM ops ORDER BY seq DESC"
INSERT_OP :: "INSERT INTO ops (seq, op_id, client_id, type, payload, ts) VALUES (?1, ?2, ?3, ?4, ?5, ?6)"
UPDATE_META :: "UPDATE meta SET value = ?2 WHERE key = ?1"
UPSERT_OBJECT :: "INSERT OR REPLACE INTO objects (id, kind, parent, x, y, w, h, rot, z, props) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"
DELETE_OBJECT :: "DELETE FROM objects WHERE id = ?1"
DELETE_ALL_OBJECTS :: "DELETE FROM objects"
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
	seq,
}

@(private = "file")
Meta_Value :: union {
	string,
	f64,
	i64,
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
	exec(db, CREATE_OBJECTS_TABLE) or_return
	insert_meta(db, "name", chamber.meta.name) or_return
	insert_meta(db, "grid_period", chamber.meta.grid_period) or_return
	insert_meta(db, "obol_hash", obol_hash[:]) or_return
	insert_meta(db, "salt", salt[:]) or_return
	insert_meta(db, "seq", chamber.seq) or_return
	exec(db, fmt.ctprintf("PRAGMA user_version = %d", MODEL_VERSION)) or_return
	exec(db, "COMMIT") or_return

	return true
}

read_chamber_db :: proc(path: string, chamber: ^core.Stored_Chamber, allocator: runtime.Allocator, busy_timeout_ms: c.int = 0) -> (ok: bool) {
	db: rawptr
	defer sqlite3_close(db)

	if sqlite3_open_v2(strings.clone_to_cstring(path, context.temp_allocator), &db, SQLITE_OPEN_READONLY, nil) != SQLITE_OK {
		return false
	}

	sqlite3_busy_timeout(db, busy_timeout_ms)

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

		case "seq":
			chamber.seq = sqlite3_column_int64(statement, 1)
			found += {.seq}
		}
	}

	return found == ~bit_set[Meta_Key]{}
}

// Reads back from the newest op and stops at the first one older than `since`, so the read costs
// only the recent ops; `ts` follows the server's clock, which normally only moves forward. `ts`
// has one-second resolution, so an op reports the end of its second and never expires early.
read_applied_ops :: proc(path: string, since: time.Time, allocator: runtime.Allocator, busy_timeout_ms: c.int = 0) -> (applied: []core.Applied_Op_Id, ok: bool) {
	db: rawptr
	defer sqlite3_close(db)

	if sqlite3_open_v2(strings.clone_to_cstring(path, context.temp_allocator), &db, SQLITE_OPEN_READONLY, nil) != SQLITE_OK {
		return nil, false
	}

	sqlite3_busy_timeout(db, busy_timeout_ms)

	statement: rawptr
	defer sqlite3_finalize(statement)

	if sqlite3_prepare_v2(db, SELECT_LATEST_OPS, -1, &statement, nil) != SQLITE_OK {
		return nil, false
	}

	since_ts := time.to_unix_seconds(since)
	read := make([dynamic]core.Applied_Op_Id, allocator)

	for {
		step := sqlite3_step(statement)
		if step != SQLITE_ROW && step != SQLITE_DONE {
			return nil, false
		}

		if step == SQLITE_DONE {
			break
		}

		ts := sqlite3_column_int64(statement, 3)
		if ts < since_ts {
			break
		}

		append(&read, core.Applied_Op_Id {
			client_id  = strings.clone(column_string(statement, 0), allocator),
			op_id      = strings.clone(column_string(statement, 1), allocator),
			seq        = sqlite3_column_int64(statement, 2),
			applied_at = time.unix(ts + 1, 0),
		})
	}

	slice.reverse(read[:])
	return read[:], true
}

read_objects :: proc(path: string, allocator: runtime.Allocator, busy_timeout_ms: c.int = 0) -> (objects: []core.Object, ok: bool) {
	db: rawptr
	defer sqlite3_close(db)

	if sqlite3_open_v2(strings.clone_to_cstring(path, context.temp_allocator), &db, SQLITE_OPEN_READONLY, nil) != SQLITE_OK {
		return nil, false
	}

	sqlite3_busy_timeout(db, busy_timeout_ms)

	statement: rawptr
	defer sqlite3_finalize(statement)

	if sqlite3_prepare_v2(db, SELECT_OBJECTS, -1, &statement, nil) != SQLITE_OK {
		return nil, false
	}

	read := make([dynamic]core.Object, allocator)

	for {
		step := sqlite3_step(statement)
		if step == SQLITE_DONE {
			return read[:], true
		}
		if step != SQLITE_ROW {
			return nil, false
		}

		append(&read, object_from_columns(statement, allocator) or_return)
	}
}

@(private = "file")
object_from_columns :: proc(statement: rawptr, allocator: runtime.Allocator) -> (object: core.Object, ok: bool) {
	row := Object_Row {
		id     = strings.clone(column_string(statement, 0), allocator),
		kind   = kind_from_stored(column_string(statement, 1)) or_return,
		parent = strings.clone(column_string(statement, 2), allocator),
		x      = sqlite3_column_double(statement, 3),
		y      = sqlite3_column_double(statement, 4),
		w      = sqlite3_column_double(statement, 5),
		h      = sqlite3_column_double(statement, 6),
		rot    = sqlite3_column_double(statement, 7),
		z      = int(sqlite3_column_int64(statement, 8)),
		props  = column_string(statement, 9),
	}

	return object_from_row(row, allocator)
}

write_chamber_ops :: proc(path: string, chamber_id: string, batch: []Pending_Op) -> (write: Ops_Write) {
	db: rawptr
	defer sqlite3_close(db)

	reason: string

	opened := sqlite3_open_v2(strings.clone_to_cstring(path, context.temp_allocator), &db, SQLITE_OPEN_READWRITE, nil)
	if opened == SQLITE_OK {
		sqlite3_busy_timeout(db, BUSY_TIMEOUT_MS)
		write, reason = write_ops_transaction(db, batch)
	} else {
		write = ops_write_failure(opened)
		reason = string(sqlite3_errmsg(db))
	}

	if write == .written {
		return
	}

	logfmt.warn("chamber_flush_failed", {"id", chamber_id}, {"count", len(batch)}, {"reason", reason}, {"transient", write == .transient_failure})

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
Op_Statements :: struct {
	insert_op:   rawptr,
	update_meta: rawptr,
	upsert:      rawptr,
	remove:      rawptr,
	remove_all:  rawptr,
}

@(private = "file")
write_ops_transaction :: proc(db: rawptr, batch: []Pending_Op) -> (write: Ops_Write, reason: string) {
	statements: Op_Statements

	write = write_batch(db, &statements, batch)
	if write != .written {
		reason = strings.clone(string(sqlite3_errmsg(db)), context.temp_allocator)
	}

	finalize_op_statements(statements)
	return
}

@(private = "file")
write_batch :: proc(db: rawptr, statements: ^Op_Statements, batch: []Pending_Op) -> Ops_Write {
	if write := exec_write(db, "PRAGMA synchronous = NORMAL"); write != .written {
		return write
	}

	if write := exec_write(db, "BEGIN IMMEDIATE"); write != .written {
		return write
	}

	if prepared := prepare_op_statements(db, statements); prepared != SQLITE_OK {
		return ops_write_failure(prepared)
	}

	for pending in batch {
		if write := write_op(statements^, pending); write != .written {
			return write
		}
	}

	if len(batch) > 0 {
		if write := write_meta(statements.update_meta, "seq", highest_seq(batch)); write != .written {
			return write
		}
	}

	return exec_write(db, "COMMIT")
}

@(private = "file")
highest_seq :: proc(batch: []Pending_Op) -> i64 {
	highest := batch[0].seq
	for pending in batch[1:] {
		highest = max(highest, pending.seq)
	}

	return highest
}

@(private = "file")
prepare_op_statements :: proc(db: rawptr, statements: ^Op_Statements) -> c.int {
	sources := [?]struct {
		sql:       cstring,
		statement: ^rawptr,
	} {
		{INSERT_OP, &statements.insert_op},
		{UPDATE_META, &statements.update_meta},
		{UPSERT_OBJECT, &statements.upsert},
		{DELETE_OBJECT, &statements.remove},
		{DELETE_ALL_OBJECTS, &statements.remove_all},
	}

	for source in sources {
		if prepared := sqlite3_prepare_v2(db, source.sql, -1, source.statement, nil); prepared != SQLITE_OK {
			return prepared
		}
	}

	return SQLITE_OK
}

@(private = "file")
finalize_op_statements :: proc(statements: Op_Statements) {
	sqlite3_finalize(statements.insert_op)
	sqlite3_finalize(statements.update_meta)
	sqlite3_finalize(statements.upsert)
	sqlite3_finalize(statements.remove)
	sqlite3_finalize(statements.remove_all)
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
write_op :: proc(statements: Op_Statements, pending: Pending_Op) -> Ops_Write {
	insert := statements.insert_op
	sqlite3_reset(insert)
	sqlite3_bind_int64(insert, 1, pending.seq)
	bind_text(insert, 2, pending.op_id)
	bind_text(insert, 3, pending.client_id)
	bind_text(insert, 4, fmt.tprint(pending.type))
	bind_text(insert, 5, pending.payload)
	sqlite3_bind_int64(insert, 6, pending.ts)
	if write := step_write(insert); write != .written {
		return write
	}

	return write_change(statements, pending.change)
}

@(private = "file")
write_change :: proc(statements: Op_Statements, change: Pending_Change) -> Ops_Write {
	if meta, changed := change.meta.?; changed {
		if write := write_meta(statements.update_meta, "name", meta.name); write != .written {
			return write
		}

		if write := write_meta(statements.update_meta, "grid_period", meta.grid_period); write != .written {
			return write
		}
	}

	if change.cleared {
		sqlite3_reset(statements.remove_all)
		if write := step_write(statements.remove_all); write != .written {
			return write
		}
	}

	for id in change.removed {
		sqlite3_reset(statements.remove)
		bind_text(statements.remove, 1, id)
		if write := step_write(statements.remove); write != .written {
			return write
		}
	}

	for row in change.upserted {
		if write := write_object_row(statements.upsert, row); write != .written {
			return write
		}
	}

	return .written
}

@(private = "file")
write_meta :: proc(update: rawptr, key: string, value: Meta_Value) -> Ops_Write {
	sqlite3_reset(update)
	bind_text(update, 1, key)

	switch typed in value {
	case string:
		bind_text(update, 2, typed)
	case f64:
		sqlite3_bind_double(update, 2, typed)
	case i64:
		sqlite3_bind_int64(update, 2, typed)
	case []byte:
		sqlite3_bind_blob(update, 2, raw_data(typed), c.int(len(typed)), nil)
	}

	return step_write(update)
}

@(private = "file")
write_object_row :: proc(upsert: rawptr, row: Object_Row) -> Ops_Write {
	sqlite3_reset(upsert)
	bind_text(upsert, 1, row.id)
	bind_text(upsert, 2, fmt.tprint(row.kind))
	bind_text(upsert, 3, row.parent)
	sqlite3_bind_double(upsert, 4, row.x)
	sqlite3_bind_double(upsert, 5, row.y)
	sqlite3_bind_double(upsert, 6, row.w)
	sqlite3_bind_double(upsert, 7, row.h)
	sqlite3_bind_double(upsert, 8, row.rot)
	sqlite3_bind_int64(upsert, 9, i64(row.z))
	bind_text(upsert, 10, row.props)

	return step_write(upsert)
}

@(private = "file")
step_write :: proc(statement: rawptr) -> Ops_Write {
	if stepped := sqlite3_step(statement); stepped != SQLITE_DONE {
		return ops_write_failure(stepped)
	}

	return .written
}

@(private = "file")
// An empty Odin string has no data pointer, which SQLite would bind as NULL rather than ''.
bind_text :: proc(statement: rawptr, index: c.int, text: string) {
	data := raw_data(text) if len(text) > 0 else transmute([^]byte)cstring("")
	sqlite3_bind_text(statement, index, data, c.int(len(text)), nil)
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
	case i64:
		bound = sqlite3_bind_int64(statement, 2, typed)
	case []byte:
		bound = sqlite3_bind_blob(statement, 2, raw_data(typed), c.int(len(typed)), nil)
	}

	return bound == SQLITE_OK && sqlite3_step(statement) == SQLITE_DONE
}
