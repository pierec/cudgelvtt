package store

import "core:c"
import "core:crypto/sha2"
import "core:fmt"
import "core:os"
import "core:slice"
import "core:strings"
import "core:testing"
import "core:time"

import "../core"

// Checkpointed chambers seeded through released binaries (see testdata/README.md). Tests copy
// these bytes to a scratch store; the committed files are never mutated.
FIXTURE_V1_0_0 :: #load("testdata/v1.0.0.db")
FIXTURE_V1_7_0 :: #load("testdata/v1.7.0.db")
FIXTURE_V1_9_0 :: #load("testdata/v1.9.0.db")

Fixture :: struct {
	bytes:  []byte,
	id:     string,
	secret: string,
	stamp:  i64,
	seq:    i64,
}

FIXTURES :: [?]Fixture {
	{FIXTURE_V1_0_0, "VRBH5G5T", "RVQ583U8P", 9, 8},
	{FIXTURE_V1_7_0, "SPFPYE96", "WK3NBPZYE", 9, 9},
	{FIXTURE_V1_9_0, "V9TEMTAF", "M4QKBHHWA", 10, 9},
}

install_fixture :: proc(t: ^testing.T, store: ^Store, fixture: Fixture) -> cstring {
	directory := fmt.tprintf("%s/%s", store.chambers_path, fixture.id)
	testing.expect(t, os.make_directory_all(directory) == nil)

	db_path := fmt.tprintf("%s/%s", directory, CHAMBER_DB_FILE)
	testing.expect(t, os.write_entire_file(db_path, fixture.bytes) == nil)

	return fmt.ctprintf("%s", db_path)
}

queried_text :: proc(t: ^testing.T, db_path: cstring, sql: cstring, location := #caller_location) -> string {
	db: rawptr
	defer sqlite3_close(db)
	testing.expect_value(t, sqlite3_open(db_path, &db), c.int(SQLITE_OK), loc = location)

	statement: rawptr
	defer sqlite3_finalize(statement)
	testing.expect_value(t, sqlite3_prepare_v2(db, sql, -1, &statement, nil), c.int(SQLITE_OK), loc = location)
	testing.expect_value(t, sqlite3_step(statement), c.int(SQLITE_ROW), loc = location)

	return strings.clone(column_text_for_test(statement, 0), context.temp_allocator)
}

meta_keys :: proc(t: ^testing.T, db_path: cstring) -> string {
	db: rawptr
	defer sqlite3_close(db)
	testing.expect_value(t, sqlite3_open(db_path, &db), c.int(SQLITE_OK))

	statement: rawptr
	defer sqlite3_finalize(statement)
	testing.expect_value(t, sqlite3_prepare_v2(db, "SELECT key FROM meta ORDER BY key", -1, &statement, nil), c.int(SQLITE_OK))

	keys := make([dynamic]string, context.temp_allocator)
	for sqlite3_step(statement) == SQLITE_ROW {
		append(&keys, strings.clone(column_text_for_test(statement, 0), context.temp_allocator))
	}

	return strings.join(keys[:], ",", context.temp_allocator)
}

schema_signature :: proc(t: ^testing.T, db_path: cstring) -> string {
	db: rawptr
	defer sqlite3_close(db)
	testing.expect_value(t, sqlite3_open(db_path, &db), c.int(SQLITE_OK))

	tables := make([dynamic]string, context.temp_allocator)
	for table in ([?]string{"meta", "ops", "recent_ops", "objects"}) {
		statement: rawptr
		defer sqlite3_finalize(statement)
		testing.expect_value(t, sqlite3_prepare_v2(db, fmt.ctprintf("PRAGMA table_info(%s)", table), -1, &statement, nil), c.int(SQLITE_OK))

		columns := make([dynamic]string, context.temp_allocator)
		for sqlite3_step(statement) == SQLITE_ROW {
			append(&columns, fmt.tprintf("%s:%s:%d:%d", column_text_for_test(statement, 1), column_text_for_test(statement, 2), sqlite3_column_int64(statement, 3), sqlite3_column_int64(statement, 5)))
		}
		append(&tables, fmt.tprintf("%s=%s", table, strings.join(columns[:], " ", context.temp_allocator)))
	}

	return strings.join(tables[:], ";", context.temp_allocator)
}

dump_rows :: proc(t: ^testing.T, db_path: cstring, sql: string, width: int) -> string {
	db: rawptr
	defer sqlite3_close(db)
	testing.expect_value(t, sqlite3_open(db_path, &db), c.int(SQLITE_OK))

	statement: rawptr
	defer sqlite3_finalize(statement)
	testing.expect_value(t, sqlite3_prepare_v2(db, strings.clone_to_cstring(sql, context.temp_allocator), -1, &statement, nil), c.int(SQLITE_OK))

	rows := make([dynamic]string, context.temp_allocator)
	for {
		stepped := sqlite3_step(statement)
		if stepped == SQLITE_DONE {
			break
		}
		testing.expect_value(t, stepped, SQLITE_ROW)

		fields := make([dynamic]string, context.temp_allocator)
		for column in 0 ..< width {
			append(&fields, strings.clone(column_text_for_test(statement, c.int(column)), context.temp_allocator))
		}
		append(&rows, strings.join(fields[:], "|", context.temp_allocator))
	}

	return strings.join(rows[:], "\n", context.temp_allocator)
}

// The objects as the fixture stored them, read without the runtime gate.
raw_objects :: proc(t: ^testing.T, db_path: cstring) -> []core.Object {
	db: rawptr
	defer sqlite3_close(db)
	testing.expect_value(t, sqlite3_open(db_path, &db), c.int(SQLITE_OK))

	statement: rawptr
	defer sqlite3_finalize(statement)
	testing.expect_value(t, sqlite3_prepare_v2(db, SELECT_OBJECTS, -1, &statement, nil), c.int(SQLITE_OK))

	objects := make([dynamic]core.Object, context.temp_allocator)
	for sqlite3_step(statement) == SQLITE_ROW {
		object, ok := object_from_columns(statement, context.temp_allocator)
		testing.expect(t, ok)
		append(&objects, object)
	}

	return objects[:]
}

// A fresh database stripped to what format 9 left: no `size` column, no op-log total, no skull
// or scale rows, stamp 9.
obliterate_to_model_version_9 :: proc(t: ^testing.T, db_path: cstring) {
	expect_raw_exec(t, db_path, "ALTER TABLE ops DROP COLUMN size")
	expect_raw_exec(t, db_path, "DELETE FROM meta WHERE key IN ('op_log_bytes', 'op_log_bytes_seq', 'skull', 'square_scale', 'hex_scale')")
	expect_raw_exec(t, db_path, "PRAGMA user_version = 9")
}

stamp_of :: proc(t: ^testing.T, db_path: cstring) -> i64 {
	return queried_int(t, db_path, "PRAGMA user_version")
}

expect_logged_contains :: proc(t: ^testing.T, logged: Logged_Lines, needle: string, location := #caller_location) {
	for line in logged.lines {
		if strings.contains(line, needle) {
			return
		}
	}

	testing.expectf(t, false, "no logged line containing %q among %v", needle, logged.lines, loc = location)
}

@(test)
a_released_chamber_database_upgrades_at_startup :: proc(t: ^testing.T) {
	for fixture in FIXTURES {
		store, root := scratch_store(t, fmt.tprintf("fixture-%s", fixture.id))
		defer os.remove_all(root)

		fresh_path := created_chamber_db(t, &store, "FRESH001")
		fresh_schema := schema_signature(t, fresh_path)

		db_path := install_fixture(t, &store, fixture)
		testing.expect_value(t, stamp_of(t, db_path), fixture.stamp)

		before_objects := raw_objects(t, db_path)
		before_payloads := dump_rows(t, db_path, "SELECT seq, op_id, client_id, type, payload, ts FROM ops ORDER BY seq", 6)
		before_recent := dump_rows(t, db_path, "SELECT client_id, op_id, seq, applied_at FROM recent_ops ORDER BY seq", 4)

		testing.expect(t, upgrade_chambers(&store))

		testing.expect_value(t, stamp_of(t, db_path), i64(MODEL_VERSION))
		testing.expect_value(t, schema_signature(t, db_path), fresh_schema)

		keys := meta_keys(t, db_path)
		for required in ([?]string{"name", "skull", "square_scale", "hex_scale", "obol_hash", "salt", "seq"}) {
			testing.expectf(t, strings.contains(keys, required), "upgraded meta %q lacks %q", keys, required)
		}
		testing.expect_value(t, queried_text(t, db_path, "SELECT value FROM meta WHERE key = 'square_scale'"), "null")
		testing.expect_value(t, queried_text(t, db_path, "SELECT value FROM meta WHERE key = 'hex_scale'"), "null")
		testing.expect_value(t, queried_int(t, db_path, "SELECT value FROM meta WHERE key = 'skull'"), 0)

		// The sweep left the recorded history and the identities of recent ops exactly as recorded.
		testing.expect_value(t, dump_rows(t, db_path, "SELECT seq, op_id, client_id, type, payload, ts FROM ops ORDER BY seq", 6), before_payloads)
		testing.expect_value(t, dump_rows(t, db_path, "SELECT client_id, op_id, seq, applied_at FROM recent_ops ORDER BY seq", 4), before_recent)
		testing.expect_value(t, queried_int(t, db_path, "SELECT value FROM meta WHERE key = 'seq'"), fixture.seq)

		chamber, outcome := loaded_chamber(&store, fixture.id)
		testing.expect_value(t, outcome, core.Chamber_Load.loaded)
		testing.expect_value(t, chamber.meta.name, "The Sunken Vault")
		testing.expect_value(t, chamber.seq, fixture.seq)
		testing.expect(t, hash_matches(chamber, fixture.secret))
		testing.expect(t, !hash_matches(chamber, "000000000"))

		port := storage_port(&store)
		loaded, ok := port.load_objects(port.user_data, fixture.id, context.temp_allocator)
		testing.expect(t, ok)
		testing.expect_value(t, len(loaded), len(before_objects))
		for expected in before_objects {
			found := false
			for object in loaded {
				if object.id == expected.id {
					found = true
					expect_same_object(t, object, expected)
				}
			}
			testing.expectf(t, found, "object %q did not load back", expected.id)
		}

		// The first write after the upgrade brings the op log's size accounting to the fresh rules.
		now := time.now()
		written_ops(t, db_path, applied_seqs(fixture.seq + 1, fixture.seq + 1, now), NO_TRUNCATION, now)
		testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops WHERE size IS NULL"), 0)
		testing.expect_value(t, op_log_total(t, db_path), queried_int(t, db_path, "SELECT SUM(size) FROM ops"))
		testing.expect_value(t, op_log_total_seq(t, db_path), fixture.seq + 1)
		testing.expect_value(t, queried_int(t, db_path, "SELECT size FROM ops WHERE seq = 1"), queried_int(t, db_path, "SELECT octet_length(op_id) + octet_length(client_id) + octet_length(type) + octet_length(payload) + 16 FROM ops WHERE seq = 1"))
	}
}

// The stored hash is sha256(salt || secret), as the core computes an obol's hash.
hash_matches :: proc(chamber: core.Stored_Chamber, secret: string) -> bool {
	digest: sha2.Context_256
	sha2.init_256(&digest)
	salt := chamber.salt
	sha2.update(&digest, salt[:])
	sha2.update(&digest, transmute([]byte)secret)
	presented: core.Obol_Hash
	sha2.final(&digest, presented[:])
	stored := chamber.obol_hash

	return slice.equal(presented[:], stored[:])
}

@(test)
a_stamp_10_database_with_scales_already_set_keeps_them :: proc(t: ^testing.T) {
	fixture := FIXTURES[2]
	store, root := scratch_store(t, "fixture-scales-kept")
	defer os.remove_all(root)

	db_path := install_fixture(t, &store, fixture)
	expect_raw_exec(t, db_path, "INSERT INTO meta (key, value) VALUES ('square_scale', '{\"amount\":5,\"unit\":\"ft\"}')")

	testing.expect(t, upgrade_chambers(&store))

	chamber, outcome := loaded_chamber(&store, fixture.id)
	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, chamber.meta.square_scale, core.Scale{5, "ft"})
	testing.expect_value(t, chamber.meta.hex_scale, nil)
	testing.expect_value(t, queried_text(t, db_path, "SELECT value FROM meta WHERE key = 'square_scale'"), `{"amount":5,"unit":"ft"}`)
	testing.expect_value(t, queried_text(t, db_path, "SELECT value FROM meta WHERE key = 'hex_scale'"), "null")
}

@(test)
a_note_without_wrap_and_a_line_without_a_style_take_their_old_meanings_at_the_upgrade :: proc(t: ^testing.T) {
	fixture := FIXTURES[2]
	store, root := scratch_store(t, "fixture-legacy-props")
	defer os.remove_all(root)

	db_path := install_fixture(t, &store, fixture)
	note_id := "00000000-0000-4000-8000-000000000002"
	unwrapped_id := "00000000-0000-4000-8000-000000000003"
	line_id := "00000000-0000-4000-8000-000000000004"
	// Built by concatenation, not ctprintf: the JSON braces would read as format verbs.
	note_sql := strings.concatenate({"UPDATE objects SET props = '", `{"text":"Old","color":"#ffd966","size":14}`, "' WHERE id = '", note_id, "'"}, context.temp_allocator)
	expect_raw_exec(t, db_path, strings.clone_to_cstring(note_sql, context.temp_allocator))
	line_sql := strings.concatenate({"UPDATE objects SET props = '", `{"width":3,"route":[1,2],"color":"#4a4036","label":"Old path","points":[{"dx":0,"dy":0},{"dx":50,"dy":0}]}`, "' WHERE id = '", line_id, "'"}, context.temp_allocator)
	expect_raw_exec(t, db_path, strings.clone_to_cstring(line_sql, context.temp_allocator))

	testing.expect(t, upgrade_chambers(&store))

	port := storage_port(&store)
	loaded, ok := port.load_objects(port.user_data, fixture.id, context.temp_allocator)
	testing.expect(t, ok)

	for object in loaded {
		if object.id == note_id {
			testing.expect_value(t, object.props.(core.Note_Props).wrap, true)
		}
		if object.id == unwrapped_id {
			testing.expect_value(t, object.props.(core.Note_Props).wrap, false)
		}
		if object.id == line_id {
			line := object.props.(core.Line_Props)
			testing.expect_value(t, line.weight, core.Line_Weight.fine)
			testing.expect_value(t, line.dash, core.Line_Dash.solid)
		}
	}

	testing.expect(t, strings.contains(queried_text(t, db_path, fmt.ctprintf("SELECT props FROM objects WHERE id = '%s'", note_id)), `"wrap":true`))
	testing.expect(t, strings.contains(queried_text(t, db_path, fmt.ctprintf("SELECT props FROM objects WHERE id = '%s'", line_id)), `"weight":"fine"`))
}

refuse_meta_inserts :: proc(t: ^testing.T, db_path: cstring) {
	expect_raw_exec(t, db_path, "CREATE TRIGGER test_upgrade_fails BEFORE INSERT ON meta BEGIN SELECT RAISE(ABORT, 'the test refuses this upgrade'); END")
}

@(test)
a_failed_upgrade_rolls_back_every_step_and_startup_continues :: proc(t: ^testing.T) {
	fixture := FIXTURES[0]
	store, root := scratch_store(t, "fixture-rollback-9")
	defer os.remove_all(root)

	db_path := install_fixture(t, &store, fixture)
	refuse_meta_inserts(t, db_path)
	keys_before := meta_keys(t, db_path)
	payloads_before := dump_rows(t, db_path, "SELECT seq, op_id, client_id, type, payload, ts FROM ops ORDER BY seq", 6)

	testing.expect(t, upgrade_chambers(&store))

	testing.expect_value(t, stamp_of(t, db_path), 9)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM pragma_table_info('ops') WHERE name = 'size'"), 0)
	testing.expect_value(t, meta_keys(t, db_path), keys_before)
	testing.expect_value(t, dump_rows(t, db_path, "SELECT seq, op_id, client_id, type, payload, ts FROM ops ORDER BY seq", 6), payloads_before)

	_, outcome := loaded_chamber(&store, fixture.id)
	testing.expect_value(t, outcome, core.Chamber_Load.failed)
}

@(test)
a_failed_upgrade_of_a_stamp_10_database_rolls_back :: proc(t: ^testing.T) {
	fixture := FIXTURES[2]
	store, root := scratch_store(t, "fixture-rollback-10")
	defer os.remove_all(root)

	db_path := install_fixture(t, &store, fixture)
	refuse_meta_inserts(t, db_path)

	testing.expect(t, upgrade_chambers(&store))

	testing.expect_value(t, stamp_of(t, db_path), 10)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM meta WHERE key IN ('square_scale', 'hex_scale')"), 0)
}

@(test)
the_sweep_logs_the_upgrade_and_a_refusal_with_their_versions :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "fixture-logs")
	defer os.remove_all(root)

	install_fixture(t, &store, FIXTURES[0])
	refused := Fixture{FIXTURES[2].bytes, "ZZZZZZZZ", "M4QKBHHWA", 12, 9}
	refused_path := install_fixture(t, &store, refused)
	expect_raw_exec(t, refused_path, "PRAGMA user_version = 12")

	// A database whose version cannot even be read: not a mismatch, so its failure line
	// must carry no found version at all.
	broken_dir := fmt.tprintf("%s/BROKEN01", store.chambers_path)
	testing.expect(t, os.make_directory_all(broken_dir) == nil)
	testing.expect(t, os.write_entire_file_from_string(fmt.tprintf("%s/%s", broken_dir, CHAMBER_DB_FILE), "not a database") == nil)

	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	testing.expect(t, upgrade_chambers(&store))

	context.logger = runner_logger
	expect_logged_contains(t, logged, "event=chamber_upgraded id=VRBH5G5T from=9 to=11")
	expect_logged_contains(t, logged, "event=chamber_upgrade_failed id=ZZZZZZZZ")
	expect_logged_contains(t, logged, "found=12")

	broken_logged := false
	for line in logged.lines {
		testing.expectf(t, !strings.contains(line, "found=-1"), "fabricated found version in %q", line)

		if strings.contains(line, "id=BROKEN01") {
			broken_logged = true
			testing.expect(t, strings.contains(line, "event=chamber_upgrade_failed"))
			testing.expectf(t, !strings.contains(line, "found="), "unreadable version logged a found field: %q", line)
			testing.expectf(t, !strings.contains(line, "supported="), "unreadable version logged a supported field: %q", line)
		}
	}
	testing.expectf(t, broken_logged, "no failure logged for the unreadable database among %v", logged.lines)
}

@(test)
a_database_already_at_the_current_version_is_not_rewritten_by_the_sweep :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "fixture-current")
	defer os.remove_all(root)

	db_path := created_chamber_db(t, &store, "AAAAAAAA")
	commit_chamber_ops(&store, "AAAAAAAA", applied_at(1))

	before_bytes, before_err := os.read_entire_file(string(db_path), context.temp_allocator)
	before_info, _ := os.stat(string(db_path), context.temp_allocator)
	testing.expect(t, before_err == nil)

	testing.expect(t, upgrade_chambers(&store))
	testing.expect(t, upgrade_chambers(&store))

	after_bytes, after_err := os.read_entire_file(string(db_path), context.temp_allocator)
	after_info, _ := os.stat(string(db_path), context.temp_allocator)
	testing.expect(t, after_err == nil)
	testing.expect(t, slice.equal(before_bytes, after_bytes))
	testing.expect_value(t, after_info.modification_time, before_info.modification_time)
}

@(test)
a_newer_or_unstamped_database_is_refused_by_the_sweep_and_every_open :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "fixture-refused")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	newer := install_fixture(t, &store, Fixture{FIXTURES[2].bytes, "NEWER001", "M4QKBHHWA", 12, 9})
	expect_raw_exec(t, newer, "PRAGMA user_version = 12")
	unstamped := install_fixture(t, &store, Fixture{FIXTURES[0].bytes, "UNSTAMP0", "RVQ583U8P", 0, 8})
	expect_raw_exec(t, unstamped, "PRAGMA user_version = 0")

	testing.expect(t, upgrade_chambers(&store))

	testing.expect_value(t, stamp_of(t, newer), 12)
	testing.expect_value(t, stamp_of(t, unstamped), 0)

	for id in ([?]string{"NEWER001", "UNSTAMP0"}) {
		_, outcome := loaded_chamber(&store, id)
		testing.expect_value(t, outcome, core.Chamber_Load.failed)

		port := storage_port(&store)
		_, objects_ok := port.load_objects(port.user_data, id, context.temp_allocator)
		testing.expect(t, !objects_ok)
		_, recent_ok := port.load_applied_ops(port.user_data, id, time.now(), context.temp_allocator)
		testing.expect(t, !recent_ok)
	}

	now := time.now()
	write, _, _ := write_chamber_ops(string(newer), "NEWER001", applied_seqs(10, 10, now), NO_TRUNCATION, now)
	testing.expect_value(t, write, Ops_Write.permanent_failure)
	testing.expect_value(t, stamp_of(t, newer), 12)
	testing.expect_value(t, queried_int(t, newer, "SELECT COUNT(*) FROM ops"), 9)
}

@(test)
an_unupgraded_database_is_refused_by_reads_and_the_writer_without_migrating :: proc(t: ^testing.T) {
	fixture := FIXTURES[1]
	store, root := scratch_store(t, "fixture-gate")
	defer os.remove_all(root)
	defer writer_release(&store.writer)

	db_path := install_fixture(t, &store, fixture)

	_, outcome := loaded_chamber(&store, fixture.id)
	testing.expect_value(t, outcome, core.Chamber_Load.failed)

	port := storage_port(&store)
	_, objects_ok := port.load_objects(port.user_data, fixture.id, context.temp_allocator)
	testing.expect(t, !objects_ok)
	_, recent_ok := port.load_applied_ops(port.user_data, fixture.id, time.now(), context.temp_allocator)
	testing.expect(t, !recent_ok)

	now := time.now()
	write, _, _ := write_chamber_ops(string(db_path), fixture.id, applied_seqs(fixture.seq + 1, fixture.seq + 1, now), NO_TRUNCATION, now)
	testing.expect_value(t, write, Ops_Write.permanent_failure)

	state := Pending_State{chamber_id = fixture.id, seq = fixture.seq}
	write, _, _ = write_chamber_ops(string(db_path), fixture.id, {}, NO_TRUNCATION, now, &state)
	testing.expect_value(t, write, Ops_Write.permanent_failure)

	// No second migration path ran: the database is exactly as the older build left it.
	testing.expect_value(t, stamp_of(t, db_path), 9)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM pragma_table_info('ops') WHERE name = 'size'"), 0)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM ops"), 9)
	testing.expect_value(t, queried_int(t, db_path, "SELECT COUNT(*) FROM meta WHERE key IN ('square_scale', 'hex_scale')"), 0)
}

@(test)
the_sweep_creates_no_missing_database :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "fixture-missing")
	defer os.remove_all(root)

	testing.expect(t, upgrade_chambers(&store))

	testing.expect(t, os.make_directory_all(fmt.tprintf("%s/EMPTY001", store.chambers_path)) == nil)
	testing.expect(t, upgrade_chambers(&store))
	testing.expect_value(t, chamber_directory_listing(&store, "EMPTY001"), "")

	entries, _ := os.read_all_directory_by_path(store.chambers_path, context.temp_allocator)
	testing.expect_value(t, len(entries), 1)
}

@(test)
the_sweep_skips_chamber_creation_staging_directories :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "fixture-staging")
	defer os.remove_all(root)

	staging := Fixture{FIXTURES[0].bytes, fmt.tprintf("%sSTAGED01", STAGING_PREFIX), "RVQ583U8P", 9, 8}
	db_path := install_fixture(t, &store, staging)

	testing.expect(t, upgrade_chambers(&store))

	testing.expect_value(t, stamp_of(t, db_path), 9)
	testing.expect(t, !os.exists(fmt.tprintf("%s/STAGED01", store.chambers_path)))
}

@(test)
an_unreadable_chambers_directory_fails_the_sweep :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "fixture-unreadable")
	defer os.remove_all(root)

	testing.expect(t, os.make_directory_all(store.chambers_path) == nil)
	testing.expect(t, os.remove_all(store.chambers_path) == nil)
	testing.expect(t, os.write_entire_file_from_string(store.chambers_path, "not a directory") == nil)

	testing.expect(t, !upgrade_chambers(&store))
}

@(test)
a_database_with_a_stored_grid_period_is_untouched_by_the_upgrade :: proc(t: ^testing.T) {
	fixture := FIXTURES[2]
	store, root := scratch_store(t, "fixture-grid-period")
	defer os.remove_all(root)

	db_path := install_fixture(t, &store, fixture)
	expect_raw_exec(t, db_path, "INSERT INTO meta (key, value) VALUES ('grid_period', 25.0)")

	testing.expect(t, upgrade_chambers(&store))

	chamber, outcome := loaded_chamber(&store, fixture.id)
	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, chamber.meta.name, "The Sunken Vault")
}
