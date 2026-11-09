// Package store is chamber persistence: SQLite db-per-chamber
// (ops log + objects projection + meta) and the chamber image dir.
// Core reaches it only through the narrow operation set of [ARCH-6].
package store

import "core:os"
import "core:path/filepath"
import "core:strings"

import "../core"

CHAMBERS_DIRECTORY :: "chambers"
CHAMBER_DB_FILE :: "chamber.db"
STAGING_PREFIX :: ".creating-"

Store :: struct {
	chambers_path: string,
}

store_init :: proc(store: ^Store, data_dir: string, allocator := context.allocator) {
	store.chambers_path, _ = filepath.join({data_dir, CHAMBERS_DIRECTORY}, allocator)
}

storage_port :: proc(store: ^Store) -> core.Storage_Port {
	return core.Storage_Port{user_data = store, count_chambers = count_chambers, create_chamber = create_chamber}
}

@(private = "file")
count_chambers :: proc(user_data: rawptr) -> (count: int, ok: bool) {
	store := (^Store)(user_data)

	entries, err := os.read_all_directory_by_path(store.chambers_path, context.temp_allocator)
	if err == os.General_Error.Not_Exist {
		return 0, true
	}
	if err != nil {
		return 0, false
	}

	for entry in entries {
		if entry.type == .Directory && !strings.has_prefix(entry.name, STAGING_PREFIX) {
			count += 1
		}
	}

	return count, true
}

@(private = "file")
create_chamber :: proc(user_data: rawptr, chamber: core.Stored_Chamber) -> core.Chamber_Creation {
	store := (^Store)(user_data)

	parent_err := os.make_directory_all(store.chambers_path)
	if parent_err != nil && parent_err != os.General_Error.Exist {
		return .failed
	}

	path, path_err := filepath.join({store.chambers_path, chamber.id}, context.temp_allocator)
	if path_err != nil {
		return .failed
	}

	if os.exists(path) {
		return .id_taken
	}

	staging_name := strings.concatenate({STAGING_PREFIX, chamber.id}, context.temp_allocator)
	staging, staging_err := filepath.join({store.chambers_path, staging_name}, context.temp_allocator)
	if staging_err != nil {
		return .failed
	}

	err := os.make_directory(staging)
	if err == os.General_Error.Exist {
		return .id_taken
	}
	if err != nil {
		return .failed
	}

	if !publish_chamber(staging, path, chamber) {
		os.remove_all(staging)
		return .failed
	}

	return .created
}

@(private = "file")
publish_chamber :: proc(staging: string, path: string, chamber: core.Stored_Chamber) -> bool {
	db_path, join_err := filepath.join({staging, CHAMBER_DB_FILE}, context.temp_allocator)
	if join_err != nil {
		return false
	}

	if !write_chamber_db(db_path, chamber) {
		return false
	}

	return os.rename(staging, path) == nil
}
