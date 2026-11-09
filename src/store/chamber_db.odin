package store

import "base:runtime"
import "core:c"
import "core:strings"

import "../core"

foreign import sqlite "../../out/libsqlite3.a"

SQLITE_OK :: 0
SQLITE_ROW :: 100
SQLITE_DONE :: 101
SQLITE_OPEN_READWRITE :: 0x00000002

SET_MODEL_VERSION :: "PRAGMA user_version = 1"
CREATE_META_TABLE :: "CREATE TABLE meta (key TEXT PRIMARY KEY NOT NULL, value NOT NULL) WITHOUT ROWID"
INSERT_META :: "INSERT INTO meta (key, value) VALUES (?1, ?2)"
SELECT_META :: "SELECT key, value FROM meta"

@(default_calling_convention = "c")
foreign sqlite {
	sqlite3_open :: proc(path: cstring, db: ^rawptr) -> c.int ---
	sqlite3_open_v2 :: proc(path: cstring, db: ^rawptr, flags: c.int, vfs: cstring) -> c.int ---
	sqlite3_close :: proc(db: rawptr) -> c.int ---
	sqlite3_exec :: proc(db: rawptr, sql: cstring, callback: rawptr, argument: rawptr, error: ^cstring) -> c.int ---
	sqlite3_prepare_v2 :: proc(db: rawptr, sql: cstring, length: c.int, statement: ^rawptr, tail: ^cstring) -> c.int ---
	sqlite3_bind_text :: proc(statement: rawptr, index: c.int, text: [^]byte, length: c.int, destructor: rawptr) -> c.int ---
	sqlite3_bind_blob :: proc(statement: rawptr, index: c.int, blob: [^]byte, length: c.int, destructor: rawptr) -> c.int ---
	sqlite3_bind_double :: proc(statement: rawptr, index: c.int, value: f64) -> c.int ---
	sqlite3_step :: proc(statement: rawptr) -> c.int ---
	sqlite3_finalize :: proc(statement: rawptr) -> c.int ---
	sqlite3_column_text :: proc(statement: rawptr, column: c.int) -> [^]byte ---
	sqlite3_column_blob :: proc(statement: rawptr, column: c.int) -> [^]byte ---
	sqlite3_column_bytes :: proc(statement: rawptr, column: c.int) -> c.int ---
	sqlite3_column_double :: proc(statement: rawptr, column: c.int) -> f64 ---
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
	insert_meta(db, "name", chamber.meta.name) or_return
	insert_meta(db, "grid_period", chamber.meta.grid_period) or_return
	insert_meta(db, "obol_hash", obol_hash[:]) or_return
	insert_meta(db, "salt", salt[:]) or_return
	exec(db, SET_MODEL_VERSION) or_return
	exec(db, "COMMIT") or_return

	return true
}

read_chamber_db :: proc(path: string, chamber: ^core.Stored_Chamber, allocator: runtime.Allocator) -> (ok: bool) {
	db: rawptr
	defer sqlite3_close(db)

	if sqlite3_open_v2(strings.clone_to_cstring(path, context.temp_allocator), &db, SQLITE_OPEN_READWRITE, nil) != SQLITE_OK {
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

	return found == ~bit_set[Meta_Key]{}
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
