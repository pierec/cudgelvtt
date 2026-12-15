package store

import "core:c"
import "core:encoding/json"
import "core:fmt"
import "core:os"
import "core:path/filepath"
import "core:slice"
import "core:strings"

import "../core"
import "../logfmt"

// The first released format (v1.0.0); the sweep upgrades it and format 10, and refuses the rest.
MIN_SUPPORTED_MODEL_VERSION :: 9

// How long one chamber's upgrade waits on a locked database. Bounded per chamber, with no
// server-wide startup deadline (ADR 0079).
UPGRADE_BUSY_TIMEOUT_MS :: 5000

SUPPORTED_MODEL_VERSIONS :: "9,10,11"

Chamber_Upgrade :: enum {
	current,
	upgraded,
	refused,
	failed,
}

// The startup sweep ([PER-8], ADR 0079): every chamber directory in turn, before any listener
// opens. Staging directories are skipped, no database is created, and no board is loaded. A
// chamber that is refused or fails is logged and the sweep moves on; only a chambers directory
// that cannot be listed at all keeps the server from starting, as before.
upgrade_chambers :: proc(store: ^Store) -> bool {
	entries, err := os.read_all_directory_by_path(store.chambers_path, context.temp_allocator)
	if err == os.General_Error.Not_Exist {
		return true
	}
	if err != nil {
		return false
	}

	names := make([dynamic]string, context.temp_allocator)
	for entry in entries {
		if entry.type == .Directory && !strings.has_prefix(entry.name, STAGING_PREFIX) {
			append(&names, entry.name)
		}
	}
	slice.sort(names[:])

	for name in names {
		db_path, path_err := filepath.join({store.chambers_path, name, CHAMBER_DB_FILE}, context.temp_allocator)
		if path_err != nil {
			logfmt.warn("chamber_upgrade_failed", {"id", name}, {"reason", "bad_chamber_path"})
			continue
		}

		if !os.exists(db_path) {
			logfmt.warn("chamber_upgrade_failed", {"id", name}, {"reason", "missing_database"})
			continue
		}

		outcome, found, reason := upgrade_chamber_database(db_path)
		switch outcome {
		case .current:
		case .upgraded:
			logfmt.info("chamber_upgraded", {"id", name}, {"from", found}, {"to", i64(MODEL_VERSION)})
		case .refused:
			logfmt.warn("chamber_upgrade_failed", {"id", name}, {"reason", reason}, {"found", found}, {"supported", SUPPORTED_MODEL_VERSIONS})
		case .failed:
			// A failure is not a version mismatch: found/supported are logged only for a
			// refused stamp that was actually read (ADR 0079), never invented here.
			logfmt.warn("chamber_upgrade_failed", {"id", name}, {"reason", reason})
		}
	}

	return true
}

// SQLite's error text dies with its connection, so a failure reason is cloned for the log line.
@(private = "file")
upgrade_reason :: proc(db: rawptr) -> string {
	return strings.clone(string(sqlite3_errmsg(db)), context.temp_allocator)
}

// Brings one chamber database to MODEL_VERSION in a single transaction ([PER-8b]): the stamp is
// rechecked inside it, every step and the final stamp run in it, and any failure rolls all of it
// back. A database already at MODEL_VERSION is only read, never rewritten. The op log is not
// recounted or trimmed and historical payloads are not touched; the first write after the
// upgrade brings the log to budget (ADR 0072, ADR 0079).
upgrade_chamber_database :: proc(path: string) -> (outcome: Chamber_Upgrade, found: i64, reason: string) {
	version, read_ok, open_reason := read_database_version(path)
	if !read_ok {
		reason = open_reason
		return .failed, found, reason
	}
	found = version

	if version == MODEL_VERSION {
		return .current, found, ""
	}
	if version < MIN_SUPPORTED_MODEL_VERSION || version > MODEL_VERSION {
		return .refused, found, "unsupported_version"
	}

	db: rawptr
	defer sqlite3_close(db)

	if sqlite3_open_v2(strings.clone_to_cstring(path, context.temp_allocator), &db, SQLITE_OPEN_READWRITE, nil) != SQLITE_OK {
		return .failed, found, upgrade_reason(db)
	}
	sqlite3_busy_timeout(db, UPGRADE_BUSY_TIMEOUT_MS)

	if !exec(db, "BEGIN IMMEDIATE") {
		return .failed, found, upgrade_reason(db)
	}

	defer if sqlite3_get_autocommit(db) == 0 {
		exec(db, "ROLLBACK")
	}

	inside, inside_read := read_model_version(db)
	if inside_read != SQLITE_OK {
		return .failed, found, upgrade_reason(db)
	}
	found = inside

	if inside == MODEL_VERSION {
		return .current, found, ""
	}
	if inside < MIN_SUPPORTED_MODEL_VERSION || inside > MODEL_VERSION {
		return .refused, found, "unsupported_version"
	}

	if inside < 10 && !upgrade_to_10(db) {
		return .failed, found, upgrade_reason(db)
	}

	if !normalize_to_11(db) {
		return .failed, found, upgrade_reason(db)
	}

	if !exec(db, model_version_pragma()) || !exec(db, "COMMIT") {
		return .failed, found, upgrade_reason(db)
	}

	return .upgraded, found, ""
}

// Model version 10 records each op's size in the op log (ADR 0072). Rows already there have none,
// and the op log's total is dropped, so the first write after the upgrade recounts it and
// measures them. The sweep itself neither recounts nor measures.
@(private = "file")
upgrade_to_10 :: proc(db: rawptr) -> bool {
	return exec(db, "ALTER TABLE ops ADD COLUMN size INTEGER") &&
		exec(db, fmt.ctprintf("DELETE FROM meta WHERE key IN ('%s', '%s')", fmt.tprint(Meta_Key.op_log_bytes), fmt.tprint(Meta_Key.op_log_bytes_seq)))
}

// Format 11 materializes the defaults the readers used to supply for rows an older build wrote
// (ADR 0079): a missing `skull` is off, missing chamber scale rows are unset, a note without
// `wrap` wraps, and a line without a weight or dash is fine and solid. Only rows that need
// converting change. Genuine optionals stay optional: absent frame scales, POI icons and line
// decorations are not materialized.
@(private = "file")
normalize_to_11 :: proc(db: rawptr) -> bool {
	if !exec(db, fmt.ctprintf("INSERT OR IGNORE INTO meta (key, value) VALUES ('%s', 0)", fmt.tprint(Meta_Key.skull))) {
		return false
	}
	if !exec(db, fmt.ctprintf("INSERT OR IGNORE INTO meta (key, value) VALUES ('%s', 'null')", fmt.tprint(Meta_Key.square_scale))) {
		return false
	}
	if !exec(db, fmt.ctprintf("INSERT OR IGNORE INTO meta (key, value) VALUES ('%s', 'null')", fmt.tprint(Meta_Key.hex_scale))) {
		return false
	}

	return normalize_object_props(db)
}

// A note as an older build stored it, before `wrap` existed; only the migration reads this form.
@(private = "file")
Legacy_Note_Props :: struct {
	text:  string,
	color: string,
	size:  int,
	wrap:  Maybe(bool),
}

@(private = "file")
Legacy_Row :: struct {
	id:    string,
	kind:  string,
	props: string,
}

// Rows are collected first, so no statement is stepped while the update runs.
@(private = "file")
normalize_object_props :: proc(db: rawptr) -> bool {
	statement: rawptr
	defer sqlite3_finalize(statement)

	select := "SELECT id, kind, props FROM objects WHERE " +
		"(kind = 'note' AND json_type(props, '$.wrap') IS NULL) OR " +
		"(kind = 'line' AND (json_type(props, '$.weight') IS NULL OR json_type(props, '$.dash') IS NULL))"
	if sqlite3_prepare_v2(db, strings.clone_to_cstring(select, context.temp_allocator), -1, &statement, nil) != SQLITE_OK {
		return false
	}

	rows := make([dynamic]Legacy_Row, context.temp_allocator)
	for {
		step := sqlite3_step(statement)
		if step == SQLITE_DONE {
			break
		}
		if step != SQLITE_ROW {
			return false
		}
		append(&rows, Legacy_Row {
			id    = strings.clone(column_string(statement, 0), context.temp_allocator),
			kind  = strings.clone(column_string(statement, 1), context.temp_allocator),
			props = strings.clone(column_string(statement, 2), context.temp_allocator),
		})
	}
	sqlite3_finalize(statement)
	statement = nil

	update: rawptr
	defer sqlite3_finalize(update)
	if sqlite3_prepare_v2(db, "UPDATE objects SET props = ?1 WHERE id = ?2", -1, &update, nil) != SQLITE_OK {
		return false
	}

	for row in rows {
		kind, kind_ok := kind_from_stored(row.kind)
		if !kind_ok {
			return false
		}

		object, object_ok := object_from_row(Object_Row{id = row.id, kind = kind, props = row.props}, context.temp_allocator)
		if !object_ok {
			return false
		}

		if kind == .note {
			// The runtime reader no longer supplies a missing `wrap` (ADR 0079); the migration
			// is where a note stored before [OBJ-9] gained it gets the wrapping it was drawn
			// with (ADR 0046).
			legacy: Legacy_Note_Props
			if json.unmarshal_string(row.props, &legacy, allocator = context.temp_allocator) != nil {
				return false
			}
			object.props = core.Note_Props{legacy.text, legacy.color, legacy.size, legacy.wrap.? or_else true}
		}

		sqlite3_reset(update)
		bind_text(update, 1, marshal_stored(props_stored(object.props, context.temp_allocator), context.temp_allocator))
		bind_text(update, 2, row.id)
		if sqlite3_step(update) != SQLITE_DONE {
			return false
		}
	}

	return true
}

@(private = "file")
read_database_version :: proc(path: string) -> (version: i64, ok: bool, reason: string) {
	db: rawptr
	defer sqlite3_close(db)

	if sqlite3_open_v2(strings.clone_to_cstring(path, context.temp_allocator), &db, SQLITE_OPEN_READONLY, nil) != SQLITE_OK {
		return -1, false, upgrade_reason(db)
	}
	sqlite3_busy_timeout(db, UPGRADE_BUSY_TIMEOUT_MS)

	stamped, result := read_model_version(db)
	if result != SQLITE_OK {
		return -1, false, upgrade_reason(db)
	}

	return stamped, true, ""
}

// [PER-8c]: every open of an existing chamber database checks the stamp against the build's
// before any chamber data is read or written. A mismatch is a load failure, never a migration.
@(private)
model_version_current :: proc(db: rawptr) -> bool {
	version, result := read_model_version(db)

	return result == SQLITE_OK && version == MODEL_VERSION
}

@(private)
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

