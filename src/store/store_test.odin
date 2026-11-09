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
