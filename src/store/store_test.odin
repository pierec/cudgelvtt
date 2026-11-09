package store

import "core:fmt"
import "core:os"
import "core:path/filepath"
import "core:testing"
import "core:time"

import "../core"

scratch_store :: proc(t: ^testing.T, label: string) -> (store: Store, root: string) {
	root = fmt.tprintf("%s/cudgelvtt-store-test-%s-%d", os.temp_directory(context.temp_allocator) or_else "/tmp", label, time.now()._nsec)
	testing.expect(t, os.make_directory_all(root) == nil)

	store_init(&store, root, context.temp_allocator)

	return store, root
}

stored_chamber :: proc(id: string) -> core.Stored_Chamber {
	return core.Stored_Chamber {
		id = id,
		meta = core.Chamber_Meta{name = "The Sunken Vault", grid_period = core.DEFAULT_GRID_PERIOD},
		obol_hash = core.Obol_Hash{0 = 1},
		salt = core.Obol_Salt{0 = 2},
	}
}

@(test)
a_created_chamber_owns_a_directory_with_its_database :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "created")
	defer os.remove_all(root)

	port := storage_port(&store)

	testing.expect_value(t, port.create_chamber(port.user_data, stored_chamber("ABCDEFGH")), core.Chamber_Creation.created)

	db_path, _ := filepath.join({store.chambers_path, "ABCDEFGH", CHAMBER_DB_FILE}, context.temp_allocator)
	testing.expect(t, os.exists(db_path))

	count, ok := port.count_chambers(port.user_data)
	testing.expect(t, ok)
	testing.expect_value(t, count, 1)
}

@(test)
a_taken_id_is_reported :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "taken")
	defer os.remove_all(root)

	port := storage_port(&store)

	port.create_chamber(port.user_data, stored_chamber("ABCDEFGH"))

	testing.expect_value(t, port.create_chamber(port.user_data, stored_chamber("ABCDEFGH")), core.Chamber_Creation.id_taken)
}

@(test)
unfinished_creations_are_not_counted :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "unfinished")
	defer os.remove_all(root)

	staging := fmt.tprintf("%s/%sABCDEFGH", store.chambers_path, STAGING_PREFIX)
	testing.expect(t, os.make_directory_all(staging) == nil)

	port := storage_port(&store)
	count, ok := port.count_chambers(port.user_data)

	testing.expect(t, ok)
	testing.expect_value(t, count, 0)
}

@(test)
a_created_chamber_loads_back :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "loaded")
	defer os.remove_all(root)

	port := storage_port(&store)
	stored := stored_chamber("ABCDEFGH")

	port.create_chamber(port.user_data, stored)

	loaded, outcome := port.load_chamber(port.user_data, "ABCDEFGH", context.temp_allocator)

	testing.expect_value(t, outcome, core.Chamber_Load.loaded)
	testing.expect_value(t, loaded.id, stored.id)
	testing.expect_value(t, loaded.meta.name, stored.meta.name)
	testing.expect_value(t, loaded.meta.grid_period, stored.meta.grid_period)
	testing.expect_value(t, loaded.obol_hash, stored.obol_hash)
	testing.expect_value(t, loaded.salt, stored.salt)
}

@(test)
a_missing_chamber_is_unknown :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "missing")
	defer os.remove_all(root)

	port := storage_port(&store)

	_, outcome := port.load_chamber(port.user_data, "ABCDEFGH", context.temp_allocator)

	testing.expect_value(t, outcome, core.Chamber_Load.unknown)
}

@(test)
a_chamber_directory_without_a_database_fails_to_load :: proc(t: ^testing.T) {
	store, root := scratch_store(t, "no-database")
	defer os.remove_all(root)

	testing.expect(t, os.make_directory_all(fmt.tprintf("%s/ABCDEFGH", store.chambers_path)) == nil)

	port := storage_port(&store)

	_, outcome := port.load_chamber(port.user_data, "ABCDEFGH", context.temp_allocator)

	testing.expect_value(t, outcome, core.Chamber_Load.failed)
}

first_random_byte :: proc(buffer: []byte) {
	for &value in buffer {
		value = 7
	}
}

second_random_byte :: proc(buffer: []byte) {
	for &value in buffer {
		value = 9
	}
}

@(test)
the_server_secret_survives_a_restart :: proc(t: ^testing.T) {
	_, root := scratch_store(t, "secret")
	defer os.remove_all(root)

	data_dir := fmt.tprintf("%s/data", root)

	first, first_ok := load_server_secret(data_dir, first_random_byte, context.temp_allocator)
	second, second_ok := load_server_secret(data_dir, second_random_byte, context.temp_allocator)

	testing.expect(t, first_ok && second_ok)
	testing.expect_value(t, len(first), SERVER_SECRET_LENGTH)
	testing.expect_value(t, string(second), string(first))
}

@(test)
the_server_secret_is_readable_only_by_its_owner :: proc(t: ^testing.T) {
	_, root := scratch_store(t, "secret-mode")
	defer os.remove_all(root)

	_, ok := load_server_secret(root, first_random_byte, context.temp_allocator)
	testing.expect(t, ok)

	info, err := os.stat(fmt.tprintf("%s/%s", root, SERVER_SECRET_FILE), context.temp_allocator)

	testing.expect(t, err == nil)
	testing.expect_value(t, info.mode, OWNER_ONLY)
}

@(test)
a_truncated_server_secret_is_refused :: proc(t: ^testing.T) {
	_, root := scratch_store(t, "secret-truncated")
	defer os.remove_all(root)

	path := fmt.tprintf("%s/%s", root, SERVER_SECRET_FILE)
	testing.expect(t, os.write_entire_file(path, []byte{1, 2, 3}) == nil)

	_, ok := load_server_secret(root, first_random_byte, context.temp_allocator)

	testing.expect(t, !ok)
}
