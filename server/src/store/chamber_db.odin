package store

import "base:runtime"
import "core:c"
import "core:encoding/json"
import "core:fmt"
import "core:reflect"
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

MODEL_VERSION :: 11
OP_LOG_MIN_SLACK_BYTES :: 65536
OP_LOG_INTEGER_FIELD_BYTES :: 8
CREATE_OPS_TABLE :: "CREATE TABLE ops (seq INTEGER PRIMARY KEY, op_id TEXT NOT NULL, client_id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL, ts INTEGER NOT NULL, size INTEGER)"
CREATE_OBJECTS_TABLE :: "CREATE TABLE objects (id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, parent TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL, rot REAL NOT NULL, z INTEGER NOT NULL, props TEXT NOT NULL) WITHOUT ROWID"
CREATE_RECENT_OPS_TABLE :: "CREATE TABLE recent_ops (seq INTEGER PRIMARY KEY, client_id TEXT NOT NULL, op_id TEXT NOT NULL, applied_at INTEGER NOT NULL)"
CREATE_META_TABLE :: "CREATE TABLE meta (key TEXT PRIMARY KEY NOT NULL, value NOT NULL) WITHOUT ROWID"
INSERT_META :: "INSERT INTO meta (key, value) VALUES (?1, ?2)"
SELECT_META :: "SELECT key, value FROM meta"
SELECT_OBJECTS :: "SELECT id, kind, parent, x, y, w, h, rot, z, props FROM objects"
SELECT_RECENT_OPS :: "SELECT client_id, op_id, seq, applied_at FROM recent_ops WHERE applied_at >= ?1 ORDER BY seq"
INSERT_OP :: "INSERT INTO ops (seq, op_id, client_id, type, payload, ts, size) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"
INSERT_RECENT_OP :: "INSERT INTO recent_ops (seq, client_id, op_id, applied_at) VALUES (?1, ?2, ?3, ?4)"
UPSERT_RECENT_OP :: "INSERT OR REPLACE INTO recent_ops (seq, client_id, op_id, applied_at) VALUES (?1, ?2, ?3, ?4)"
DELETE_EXPIRED_RECENT_OPS :: "DELETE FROM recent_ops WHERE applied_at < ?1"
SELECT_OP_SIZES_OLDEST_FIRST :: "SELECT seq, size FROM ops ORDER BY seq"
MEASURED_OP_SIZE :: "octet_length(op_id) + octet_length(client_id) + octet_length(type) + octet_length(payload) + 16"
SELECT_OP_SIZES_NEWEST_FIRST :: "SELECT seq, COALESCE(size, " + MEASURED_OP_SIZE + ") FROM ops ORDER BY seq DESC"
FILL_OP_SIZES :: "UPDATE ops SET size = " + MEASURED_OP_SIZE + " WHERE size IS NULL"
DELETE_OPS_THROUGH :: "DELETE FROM ops WHERE seq <= ?1"
UPDATE_META :: "UPDATE meta SET value = ?2 WHERE key = ?1"
UPSERT_META :: "INSERT OR REPLACE INTO meta (key, value) VALUES (?1, ?2)"
UPSERT_OBJECT :: "INSERT OR REPLACE INTO objects (id, kind, parent, x, y, w, h, rot, z, props) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"
DELETE_OBJECT :: "DELETE FROM objects WHERE id = ?1"
DELETE_OBJECTS :: "DELETE FROM objects"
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
	sqlite3_changes :: proc(db: rawptr) -> c.int ---
}

Ops_Write :: enum {
	written,
	transient_failure,
	permanent_failure,
}

@(private)
Meta_Key :: enum {
	name,
	skull,
	square_scale,
	hex_scale,
	obol_hash,
	salt,
	seq,
	op_log_bytes,
	op_log_bytes_seq,
}

@(private = "file")
Meta_Value :: union {
	string,
	i64,
	bool,
	[]byte,
}

@(private)
write_chamber_db :: proc(path: string, chamber: core.Stored_Chamber) -> bool {
	db: rawptr
	defer sqlite3_close(db)

	if sqlite3_open(strings.clone_to_cstring(path, context.temp_allocator), &db) != SQLITE_OK {
		return false
	}

	salt, obol_hash := chamber.salt, chamber.obol_hash

	exec(db, "PRAGMA auto_vacuum = INCREMENTAL") or_return
	exec(db, "PRAGMA journal_mode = WAL") or_return
	exec(db, "BEGIN IMMEDIATE") or_return
	exec(db, CREATE_META_TABLE) or_return
	exec(db, CREATE_OPS_TABLE) or_return
	exec(db, CREATE_RECENT_OPS_TABLE) or_return
	exec(db, CREATE_OBJECTS_TABLE) or_return
	insert_meta(db, .name, chamber.meta.name) or_return
	insert_meta(db, .skull, chamber.meta.skull) or_return
	insert_meta(db, .square_scale, scale_stored_text(chamber.meta.square_scale)) or_return
	insert_meta(db, .hex_scale, scale_stored_text(chamber.meta.hex_scale)) or_return
	insert_meta(db, .obol_hash, obol_hash[:]) or_return
	insert_meta(db, .salt, salt[:]) or_return
	insert_meta(db, .seq, chamber.seq) or_return
	insert_meta(db, .op_log_bytes, i64(0)) or_return
	insert_meta(db, .op_log_bytes_seq, chamber.seq) or_return
	exec(db, model_version_pragma()) or_return
	exec(db, "COMMIT") or_return

	return true
}

// Records MODEL_VERSION in a database that is created at it or upgraded to it (ADR 0079).
@(private)
model_version_pragma :: proc() -> cstring {
	return fmt.ctprintf("PRAGMA user_version = %d", MODEL_VERSION)
}

// Opens a chamber database read-only at the current model version and prepares `sql` on it.
@(private = "file")
open_read_statement :: proc(path: string, busy_timeout_ms: c.int, sql: cstring) -> (db: rawptr, statement: rawptr, ok: bool) {
	if sqlite3_open_v2(strings.clone_to_cstring(path, context.temp_allocator), &db, SQLITE_OPEN_READONLY, nil) != SQLITE_OK {
		return nil, nil, false
	}

	sqlite3_busy_timeout(db, busy_timeout_ms)

	if !model_version_current(db) {
		sqlite3_close(db)
		return nil, nil, false
	}

	if sqlite3_prepare_v2(db, sql, -1, &statement, nil) != SQLITE_OK {
		sqlite3_finalize(statement)
		sqlite3_close(db)
		return nil, nil, false
	}

	return db, statement, true
}

@(private)
read_chamber_db :: proc(path: string, chamber: ^core.Stored_Chamber, allocator: runtime.Allocator, busy_timeout_ms: c.int = 0) -> (ok: bool) {
	db, statement, opened := open_read_statement(path, busy_timeout_ms, SELECT_META)
	if !opened {
		return false
	}
	defer sqlite3_close(db)
	defer sqlite3_finalize(statement)

	found: bit_set[Meta_Key]

	for {
		step := sqlite3_step(statement)
		if step == SQLITE_DONE {
			break
		}
		if step != SQLITE_ROW {
			return false
		}

		key, known := reflect.enum_from_name(Meta_Key, column_string(statement, 0))
		if !known {
			continue
		}

		#partial switch key {
		case .name:
			chamber.meta.name = strings.clone(column_string(statement, 1), allocator)
			found += {.name}

		case .skull:
			chamber.meta.skull = sqlite3_column_int64(statement, 1) != 0
			found += {.skull}

		case .square_scale:
			chamber.meta.square_scale = scale_from_stored(column_string(statement, 1), allocator) or_return
			found += {.square_scale}

		case .hex_scale:
			chamber.meta.hex_scale = scale_from_stored(column_string(statement, 1), allocator) or_return
			found += {.hex_scale}

		case .obol_hash:
			column_blob_into(statement, 1, chamber.obol_hash[:]) or_return
			found += {.obol_hash}

		case .salt:
			column_blob_into(statement, 1, chamber.salt[:]) or_return
			found += {.salt}

		case .seq:
			chamber.seq = sqlite3_column_int64(statement, 1)
			found += {.seq}
		}
	}

	required: bit_set[Meta_Key] = {.name, .skull, .square_scale, .hex_scale, .obol_hash, .salt, .seq}

	return found & required == required
}

// The op log is never read: each client's recent ops of [OPS-8] come from `recent_ops`, which
// every write keeps to the ops applied within RECENT_OP_LIFETIME (ADR 0042).
@(private)
read_applied_ops :: proc(path: string, since: time.Time, allocator: runtime.Allocator, busy_timeout_ms: c.int = 0) -> (applied: []core.Applied_Op_Id, ok: bool) {
	db, statement, opened := open_read_statement(path, busy_timeout_ms, SELECT_RECENT_OPS)
	if !opened {
		return nil, false
	}
	defer sqlite3_close(db)
	defer sqlite3_finalize(statement)

	sqlite3_bind_int64(statement, 1, unix_milliseconds(since))
	read := make([dynamic]core.Applied_Op_Id, allocator)

	for {
		step := sqlite3_step(statement)
		if step == SQLITE_DONE {
			return read[:], true
		}
		if step != SQLITE_ROW {
			return nil, false
		}

		append(&read, core.Applied_Op_Id {
			client_id  = strings.clone(column_string(statement, 0), allocator),
			op_id      = strings.clone(column_string(statement, 1), allocator),
			seq        = sqlite3_column_int64(statement, 2),
			applied_at = time.unix(0, sqlite3_column_int64(statement, 3) * i64(time.Millisecond)),
		})
	}
}

@(private)
unix_milliseconds :: proc(moment: time.Time) -> i64 {
	return time.to_unix_nanoseconds(moment) / i64(time.Millisecond)
}

// A stored time is rounded up to the millisecond, so a recent op never expires early.
@(private)
unix_milliseconds_rounded_up :: proc(moment: time.Time) -> i64 {
	return (time.to_unix_nanoseconds(moment) + i64(time.Millisecond) - 1) / i64(time.Millisecond)
}

@(private)
read_objects :: proc(path: string, allocator: runtime.Allocator, busy_timeout_ms: c.int = 0) -> (objects: []core.Object, ok: bool) {
	db, statement, opened := open_read_statement(path, busy_timeout_ms, SELECT_OBJECTS)
	if !opened {
		return nil, false
	}
	defer sqlite3_close(db)
	defer sqlite3_finalize(statement)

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

@(private)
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

// `truncated` counts the ops removed from the op log ([PER-4f]). The pages they freed go back to
// the file system after the commit; if that fails, `vacuum_failure` says why, and the next
// truncation frees them. With a full state, the batch's ops are the chamber's held ops in seq order.
@(private)
write_chamber_ops :: proc(path: string, chamber_id: string, batch: []Pending_Op, op_log_retain_bytes: int, now: time.Time, state: ^Pending_State = nil) -> (write: Ops_Write, truncated: int, vacuum_failure: Maybe(string)) {
	db: rawptr
	defer sqlite3_close(db)

	reason: string

	opened := sqlite3_open_v2(strings.clone_to_cstring(path, context.temp_allocator), &db, SQLITE_OPEN_READWRITE, nil)
	if opened == SQLITE_OK {
		sqlite3_busy_timeout(db, BUSY_TIMEOUT_MS)
		write, truncated, reason = write_ops_transaction(db, batch, state, op_log_retain_bytes, now)
	} else {
		write = ops_write_failure(opened)
		reason = string(sqlite3_errmsg(db))
	}

	if write == .written {
		if truncated > 0 && !exec(db, "PRAGMA incremental_vacuum") {
			vacuum_failure = strings.clone(string(sqlite3_errmsg(db)), context.temp_allocator)
		}

		return
	}

	failed_event := "chamber_state_write_failed" if state != nil else "chamber_flush_failed"
	logfmt.warn(failed_event, {"id", chamber_id}, {"count", len(batch)}, {"reason", reason}, {"transient", write == .transient_failure})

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
	insert_op:      rawptr,
	insert_recent:  rawptr,
	upsert_recent:  rawptr,
	expire_recent:  rawptr,
	update_meta:    rawptr,
	upsert_meta:    rawptr,
	upsert:         rawptr,
	remove:         rawptr,
	remove_all:     rawptr,
	op_log_total:   rawptr,
	oldest_sizes:   rawptr,
	remove_through: rawptr,
}

// The running total of the op log's bytes in `meta`, as the write found it (ADR 0072). It is stale
// when missing, as after the 9-to-10 upgrade dropped it, or when it was counted at a seq other than the chamber's, as
// after an older build wrote.
@(private = "file")
Op_Log_Total :: struct {
	seq:   i64,
	bytes: i64,
	stale: bool,
}

@(private = "file")
write_ops_transaction :: proc(db: rawptr, batch: []Pending_Op, state: ^Pending_State, op_log_retain_bytes: int, now: time.Time) -> (write: Ops_Write, truncated: int, reason: string) {
	statements: Op_Statements

	write, truncated, reason = write_batch(db, &statements, batch, state, op_log_retain_bytes, now)
	if write != .written && reason == "" {
		reason = strings.clone(string(sqlite3_errmsg(db)), context.temp_allocator)
	}

	finalize_op_statements(statements)
	return
}

// A full state replaces the stored projection and the ops' rows follow it: an op at or below the
// state's seq is already in the state and adds its row only, and a later one also applies its change.
@(private = "file")
write_batch :: proc(db: rawptr, statements: ^Op_Statements, batch: []Pending_Op, state: ^Pending_State, op_log_retain_bytes: int, now: time.Time) -> (write: Ops_Write, truncated: int, reason: string) {
	if write = exec_write(db, "PRAGMA synchronous = NORMAL"); write != .written {
		return
	}

	if write = exec_write(db, "BEGIN IMMEDIATE"); write != .written {
		return
	}

	// [PER-8c]: a writer never migrates or writes a database at another version; the startup
	// sweep (ADR 0079) is the only upgrade path, so one restored mid-run waits for a restart.
	version, read := read_model_version(db)
	if read != SQLITE_OK {
		return ops_write_failure(read), 0, ""
	}
	if version != MODEL_VERSION {
		reason = fmt.tprintf("unsupported chamber database version %d, expected %d", version, MODEL_VERSION)
		return .permanent_failure, 0, reason
	}

	if prepared := prepare_op_statements(db, statements); prepared != SQLITE_OK {
		return ops_write_failure(prepared), 0, ""
	}

	total: Op_Log_Total
	if total, write = read_op_log_total(statements.op_log_total); write != .written {
		return
	}

	if state != nil {
		if write = write_full_state(statements^, state^); write != .written {
			return
		}
	}

	for pending in batch {
		bytes := op_log_bytes(pending)

		if write = write_op(statements^, pending, bytes, state == nil || pending.seq > state.seq); write != .written {
			return
		}

		total.bytes += bytes
	}

	if write = expire_recent_ops(statements.expire_recent, now); write != .written {
		return
	}

	if len(batch) > 0 || state != nil {
		total.seq = written_seq(batch, state)

		if write = write_meta(statements.update_meta, .seq, total.seq); write != .written {
			return
		}
	}

	if write, truncated = bound_op_log(db, statements^, total, op_log_retain_bytes); write != .written {
		return
	}

	return exec_write(db, "COMMIT"), truncated, ""
}

// [PER-4e]: the stored bytes of each field [PER-2] records, its seq and timestamp at 8 bytes each.
// MEASURED_OP_SIZE counts a stored row the same way.
@(private)
op_log_bytes :: proc(pending: Pending_Op) -> i64 {
	fields := len(pending.op_id) + len(pending.client_id) + len(op_type_stored(pending.type)) + len(pending.payload)

	return i64(fields + 2 * OP_LOG_INTEGER_FIELD_BYTES)
}

@(private = "file")
op_type_stored :: proc(type: core.Op_Type) -> string {
	return fmt.tprint(type)
}

@(private = "file")
read_op_log_total :: proc(select: rawptr) -> (total: Op_Log_Total, write: Ops_Write) {
	sqlite3_reset(select)
	defer sqlite3_reset(select)

	counted_seq: i64
	counted, counted_at := false, false

	for {
		stepped := sqlite3_step(select)
		if stepped == SQLITE_DONE {
			break
		}
		if stepped != SQLITE_ROW {
			return {}, ops_write_failure(stepped)
		}

		value := sqlite3_column_int64(select, 1)

		if key, known := reflect.enum_from_name(Meta_Key, column_string(select, 0)); known {
			#partial switch key {
			case .seq:
				total.seq = value
			case .op_log_bytes:
				total.bytes, counted = value, true
			case .op_log_bytes_seq:
				counted_seq, counted_at = value, true
			}
		}
	}

	total.stale = !counted || !counted_at || counted_seq != total.seq

	return total, .written
}

// Truncates or recounts the op log, then records its total with the seq it reflects.
@(private = "file")
bound_op_log :: proc(db: rawptr, statements: Op_Statements, total: Op_Log_Total, op_log_retain_bytes: int) -> (write: Ops_Write, truncated: int) {
	kept: i64

	if total.stale {
		write, truncated, kept = recount_op_log(db, statements, op_log_retain_bytes)
	} else {
		write, truncated, kept = truncate_op_log(db, statements, total.bytes, op_log_retain_bytes)
	}

	if write != .written {
		return
	}

	if write = write_meta(statements.upsert_meta, .op_log_bytes, kept); write != .written {
		return
	}

	return write_meta(statements.upsert_meta, .op_log_bytes_seq, total.seq), truncated
}

@(private = "file")
expire_recent_ops :: proc(expire: rawptr, now: time.Time) -> Ops_Write {
	sqlite3_reset(expire)
	sqlite3_bind_int64(expire, 1, unix_milliseconds(time.time_add(now, -core.RECENT_OP_LIFETIME)))

	return step_write(expire)
}

// [PER-4f]: the slack lets deletes come in batches, so a busy chamber does not truncate on every write.
@(private)
op_log_truncation_due :: proc(bytes: i64, op_log_retain_bytes: int) -> bool {
	slack := max(OP_LOG_MIN_SLACK_BYTES, op_log_retain_bytes / 10)

	return bytes > i64(op_log_retain_bytes) + i64(slack)
}

// Reads the sizes of the oldest ops only, until the rest fit, so a write never reads the whole op log.
@(private = "file")
truncate_op_log :: proc(db: rawptr, statements: Op_Statements, bytes: i64, op_log_retain_bytes: int) -> (write: Ops_Write, truncated: int, kept: i64) {
	if !op_log_truncation_due(bytes, op_log_retain_bytes) {
		return .written, 0, bytes
	}

	oldest := statements.oldest_sizes
	sqlite3_reset(oldest)
	defer sqlite3_reset(oldest)

	kept = bytes
	through: i64

	for kept > i64(op_log_retain_bytes) {
		stepped := sqlite3_step(oldest)
		if stepped == SQLITE_DONE {
			kept = 0
			break
		}
		if stepped != SQLITE_ROW {
			return ops_write_failure(stepped), 0, bytes
		}

		through = sqlite3_column_int64(oldest, 0)
		kept -= sqlite3_column_int64(oldest, 1)
	}

	write, truncated = remove_ops_through(db, statements, through)

	return write, truncated, max(kept, 0)
}

// ADR 0072: puts a stale total right, whatever left it stale. Every op is counted again, and one
// without a size, as an older build or an upgrade leaves it, is measured once. The oldest ops [PER-4f]
// removes go before the rest are measured, so an oversized op log is not rewritten in full.
@(private = "file")
recount_op_log :: proc(db: rawptr, statements: Op_Statements, op_log_retain_bytes: int) -> (write: Ops_Write, truncated: int, kept: i64) {
	newest: rawptr
	defer sqlite3_finalize(newest)

	if prepared := sqlite3_prepare_v2(db, SELECT_OP_SIZES_NEWEST_FIRST, -1, &newest, nil); prepared != SQLITE_OK {
		return ops_write_failure(prepared), 0, 0
	}

	bytes: i64
	cut: Maybe(i64)

	for {
		stepped := sqlite3_step(newest)
		if stepped == SQLITE_DONE {
			break
		}
		if stepped != SQLITE_ROW {
			return ops_write_failure(stepped), 0, 0
		}

		seq, size := sqlite3_column_int64(newest, 0), sqlite3_column_int64(newest, 1)
		bytes += size

		if cut == nil && kept + size > i64(op_log_retain_bytes) {
			cut = seq
		} else if cut == nil {
			kept += size
		}
	}

	if through, cutting := cut.?; cutting && op_log_truncation_due(bytes, op_log_retain_bytes) {
		if write, truncated = remove_ops_through(db, statements, through); write != .written {
			return
		}
	} else {
		kept = bytes
	}

	return exec_write(db, FILL_OP_SIZES), truncated, kept
}

@(private = "file")
remove_ops_through :: proc(db: rawptr, statements: Op_Statements, through: i64) -> (write: Ops_Write, truncated: int) {
	sqlite3_reset(statements.remove_through)
	sqlite3_bind_int64(statements.remove_through, 1, through)

	if write = step_write(statements.remove_through); write != .written {
		return
	}

	return .written, int(sqlite3_changes(db))
}

// The seq storage holds once the batch is written: its newest op's, or the full state's if that is newer.
@(private)
written_seq :: proc(batch: []Pending_Op, state: ^Pending_State) -> (seq: i64) {
	if state != nil {
		seq = state.seq
	}

	for pending in batch {
		seq = max(seq, pending.seq)
	}

	return seq
}

@(private = "file")
prepare_op_statements :: proc(db: rawptr, statements: ^Op_Statements) -> c.int {
	op_log_total_sql := fmt.ctprintf("SELECT key, value FROM meta WHERE key IN ('%s', '%s', '%s')", fmt.tprint(Meta_Key.seq), fmt.tprint(Meta_Key.op_log_bytes), fmt.tprint(Meta_Key.op_log_bytes_seq))

	sources := [?]struct {
		sql:       cstring,
		statement: ^rawptr,
	} {
		{INSERT_OP, &statements.insert_op},
		{INSERT_RECENT_OP, &statements.insert_recent},
		{UPSERT_RECENT_OP, &statements.upsert_recent},
		{DELETE_EXPIRED_RECENT_OPS, &statements.expire_recent},
		{UPDATE_META, &statements.update_meta},
		{UPSERT_META, &statements.upsert_meta},
		{UPSERT_OBJECT, &statements.upsert},
		{DELETE_OBJECT, &statements.remove},
		{DELETE_OBJECTS, &statements.remove_all},
		{op_log_total_sql, &statements.op_log_total},
		{SELECT_OP_SIZES_OLDEST_FIRST, &statements.oldest_sizes},
		{DELETE_OPS_THROUGH, &statements.remove_through},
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
	sqlite3_finalize(statements.insert_recent)
	sqlite3_finalize(statements.upsert_recent)
	sqlite3_finalize(statements.expire_recent)
	sqlite3_finalize(statements.update_meta)
	sqlite3_finalize(statements.upsert_meta)
	sqlite3_finalize(statements.upsert)
	sqlite3_finalize(statements.remove)
	sqlite3_finalize(statements.remove_all)
	sqlite3_finalize(statements.op_log_total)
	sqlite3_finalize(statements.oldest_sizes)
	sqlite3_finalize(statements.remove_through)
}

@(private)
exec_write :: proc(db: rawptr, sql: cstring) -> Ops_Write {
	result := sqlite3_exec(db, sql, nil, nil, nil)
	if result != SQLITE_OK {
		return ops_write_failure(result)
	}

	return .written
}

// An op's row goes into the op log; when it `applies`, its identity and its change are written too.
@(private = "file")
write_op :: proc(statements: Op_Statements, pending: Pending_Op, bytes: i64, applies: bool) -> Ops_Write {
	insert := statements.insert_op
	sqlite3_reset(insert)
	sqlite3_bind_int64(insert, 1, pending.seq)
	bind_text(insert, 2, pending.op_id)
	bind_text(insert, 3, pending.client_id)
	bind_text(insert, 4, op_type_stored(pending.type))
	bind_text(insert, 5, pending.payload)
	sqlite3_bind_int64(insert, 6, time.to_unix_seconds(pending.applied_at))
	sqlite3_bind_int64(insert, 7, bytes)
	if write := step_write(insert); write != .written {
		return write
	}

	if !applies {
		return .written
	}

	recent := core.Applied_Op_Id{pending.client_id, pending.op_id, pending.seq, pending.applied_at}
	if write := write_recent_op(statements.insert_recent, recent); write != .written {
		return write
	}

	return write_change(statements, pending.change)
}

@(private = "file")
write_recent_op :: proc(insert: rawptr, recent: core.Applied_Op_Id) -> Ops_Write {
	sqlite3_reset(insert)
	sqlite3_bind_int64(insert, 1, recent.seq)
	bind_text(insert, 2, recent.client_id)
	bind_text(insert, 3, recent.op_id)
	sqlite3_bind_int64(insert, 4, unix_milliseconds_rounded_up(recent.applied_at))

	return step_write(insert)
}

// [PER-2g]: every object, the meta and each client's recent ops, as the chamber held them.
@(private = "file")
write_full_state :: proc(statements: Op_Statements, state: Pending_State) -> Ops_Write {
	sqlite3_reset(statements.remove_all)
	if write := step_write(statements.remove_all); write != .written {
		return write
	}

	for row in state.objects {
		if write := write_object_row(statements.upsert, row); write != .written {
			return write
		}
	}

	if write := write_chamber_meta(statements, state.meta); write != .written {
		return write
	}

	for recent in state.recent_ops {
		if write := write_recent_op(statements.upsert_recent, recent); write != .written {
			return write
		}
	}

	return .written
}

@(private = "file")
write_change :: proc(statements: Op_Statements, change: Pending_Change) -> Ops_Write {
	if meta, changed := change.meta.?; changed {
		if write := write_chamber_meta(statements, meta); write != .written {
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
write_chamber_meta :: proc(statements: Op_Statements, meta: core.Chamber_Meta) -> Ops_Write {
	if write := write_meta(statements.update_meta, .name, meta.name); write != .written {
		return write
	}

	if write := write_meta(statements.upsert_meta, .skull, meta.skull); write != .written {
		return write
	}

	if write := write_meta(statements.upsert_meta, .square_scale, scale_stored_text(meta.square_scale)); write != .written {
		return write
	}

	return write_meta(statements.upsert_meta, .hex_scale, scale_stored_text(meta.hex_scale))
}

@(private = "file")
write_meta :: proc(update: rawptr, key: Meta_Key, value: Meta_Value) -> Ops_Write {
	sqlite3_reset(update)
	bind_text(update, 1, fmt.tprint(key))
	bind_meta_value(update, 2, value)

	return step_write(update)
}

// A chamber scale's `meta` row holds the scale as JSON text, or `null` when it is unset, since
// `value` refuses SQL NULL. Every format-11 database carries both rows: creation writes them,
// and the 10-to-11 migration adds them where an older build left none (ADR 0077, ADR 0079).
@(private = "file")
scale_stored_text :: proc(scale: Maybe(core.Scale)) -> string {
	return marshal_stored(scale_stored(scale), context.temp_allocator)
}

@(private = "file")
scale_from_stored :: proc(text: string, allocator: runtime.Allocator) -> (scale: Maybe(core.Scale), ok: bool) {
	stored: Maybe(Scale_Stored)
	if json.unmarshal_string(text, &stored, allocator = allocator) != nil {
		return nil, false
	}

	return scale_from_stored_value(stored), true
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
bind_meta_value :: proc(statement: rawptr, index: c.int, value: Meta_Value) -> c.int {
	switch typed in value {
	case string:
		return sqlite3_bind_text(statement, index, text_data(typed), c.int(len(typed)), nil)
	case i64:
		return sqlite3_bind_int64(statement, index, typed)
	case bool:
		return sqlite3_bind_int64(statement, index, i64(typed))
	case []byte:
		return sqlite3_bind_blob(statement, index, raw_data(typed), c.int(len(typed)), nil)
	}

	return SQLITE_OK
}

@(private)
// An empty Odin string has no data pointer, which SQLite would bind as NULL rather than ''.
text_data :: proc(text: string) -> [^]byte {
	return raw_data(text) if len(text) > 0 else transmute([^]byte)cstring("")
}

@(private)
bind_text :: proc(statement: rawptr, index: c.int, text: string) {
	sqlite3_bind_text(statement, index, text_data(text), c.int(len(text)), nil)
}

@(private)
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

@(private)
exec :: proc(db: rawptr, sql: cstring) -> bool {
	return sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK
}

@(private = "file")
insert_meta :: proc(db: rawptr, key: Meta_Key, value: Meta_Value) -> bool {
	statement: rawptr
	defer sqlite3_finalize(statement)

	if sqlite3_prepare_v2(db, INSERT_META, -1, &statement, nil) != SQLITE_OK {
		return false
	}

	key_name := fmt.tprint(key)
	if sqlite3_bind_text(statement, 1, text_data(key_name), c.int(len(key_name)), nil) != SQLITE_OK {
		return false
	}

	return bind_meta_value(statement, 2, value) == SQLITE_OK && sqlite3_step(statement) == SQLITE_DONE
}
