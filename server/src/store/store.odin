// Package store is chamber persistence: SQLite db-per-chamber
// (ops log + objects projection + meta) and the chamber image dir.
// Core reaches it only through the narrow operation set of [ARCH-6].
package store

import "base:runtime"
import "core:c"
import "core:sync"
import "core:os"
import "core:path/filepath"
import "core:strings"
import "core:time"

import "../core"

CHAMBERS_DIRECTORY :: "chambers"
CHAMBER_DB_FILE :: "chamber.db"
STAGING_PREFIX :: ".creating-"
SERVER_SECRET_FILE :: "server.secret"
SERVER_SECRET_STAGING_FILE :: ".server.secret.staging"
SERVER_SECRET_LENGTH :: 32
OWNER_ONLY :: os.Permissions{.Read_User, .Write_User}

// `read_busy_timeout_ms` is how long a load waits for a database the writer has locked. It must
// stay zero while loads run on an event loop.
Store :: struct {
	chambers_path:        string,
	writer:               Writer,
	read_busy_timeout_ms: c.int,
	image_writes:         [IMAGE_WRITE_LOCKS]sync.Mutex,
}

store_init :: proc(store: ^Store, data_dir: string, allocator := context.allocator) {
	store.chambers_path, _ = filepath.join({data_dir, CHAMBERS_DIRECTORY}, allocator)
}

storage_port :: proc(store: ^Store) -> core.Storage_Port {
	return core.Storage_Port {
		user_data = store,
		count_chambers = count_chambers,
		create_chamber = create_chamber,
		load_chamber = load_chamber,
		load_applied_ops = load_applied_ops,
		load_objects = load_objects,
		append_op = append_op,
		request_flush = request_flush,
		write_image = write_image,
		open_image = open_image,
		read_image_chunk = read_image_chunk,
		close_image = close_image,
		has_unwritten_ops = has_unwritten_ops,
		wanted_full_states = wanted_full_states,
		hand_full_state = hand_full_state,
	}
}

load_server_secret :: proc(data_dir: string, random_bytes: core.Random_Bytes, allocator := context.allocator) -> (secret: []byte, ok: bool) {
	path, path_err := filepath.join({data_dir, SERVER_SECRET_FILE}, context.temp_allocator)
	if path_err != nil {
		return nil, false
	}

	contents, read_err := os.read_entire_file(path, allocator)
	if read_err == nil {
		return contents, len(contents) == SERVER_SECRET_LENGTH
	}
	if read_err != os.General_Error.Not_Exist {
		return nil, false
	}

	secret = make([]byte, SERVER_SECRET_LENGTH, allocator)
	random_bytes(secret)

	return secret, persist_server_secret(data_dir, path, secret)
}

@(private = "file")
persist_server_secret :: proc(data_dir: string, path: string, secret: []byte) -> bool {
	directory_err := os.make_directory_all(data_dir)
	if directory_err != nil && directory_err != os.General_Error.Exist {
		return false
	}

	staging, staging_err := filepath.join({data_dir, SERVER_SECRET_STAGING_FILE}, context.temp_allocator)
	if staging_err != nil {
		return false
	}

	os.remove(staging)

	file, open_err := os.open(staging, {.Write, .Create, .Excl}, OWNER_ONLY)
	if open_err != nil {
		return false
	}

	written, write_err := os.write(file, secret)
	sync_err := os.sync(file)
	close_err := os.close(file)

	if write_err != nil || written != len(secret) || sync_err != nil || close_err != nil {
		os.remove(staging)
		return false
	}

	return os.rename(staging, path) == nil
}

// Names arrive from outside the store; only a single plain path segment may be joined into a path.
@(private)
safe_segment :: proc(name: string) -> bool {
	if name == "" || name == "." || name == ".." {
		return false
	}

	return !strings.contains_any(name, "/\\\x00")
}

@(private = "file")
load_chamber :: proc(user_data: rawptr, id: string, allocator: runtime.Allocator) -> (chamber: core.Stored_Chamber, outcome: core.Chamber_Load) {
	store := (^Store)(user_data)

	if !safe_segment(id) {
		return {}, .failed
	}

	directory, directory_err := filepath.join({store.chambers_path, id}, context.temp_allocator)
	if directory_err != nil {
		return {}, .failed
	}

	if !os.exists(directory) {
		return {}, .unknown
	}

	db_path, db_path_err := filepath.join({directory, CHAMBER_DB_FILE}, context.temp_allocator)
	if db_path_err != nil {
		return {}, .failed
	}

	if !read_chamber_db(db_path, &chamber, allocator, store.read_busy_timeout_ms) {
		return {}, .failed
	}

	chamber.id = strings.clone(id, allocator)

	return chamber, .loaded
}

@(private = "file")
load_applied_ops :: proc(user_data: rawptr, chamber_id: string, since: time.Time, allocator: runtime.Allocator) -> (applied: []core.Applied_Op_Id, ok: bool) {
	store := (^Store)(user_data)

	if !safe_segment(chamber_id) {
		return nil, false
	}

	db_path, db_path_err := filepath.join({store.chambers_path, chamber_id, CHAMBER_DB_FILE}, context.temp_allocator)
	if db_path_err != nil {
		return nil, false
	}

	return read_applied_ops(db_path, since, allocator, store.read_busy_timeout_ms)
}

@(private = "file")
load_objects :: proc(user_data: rawptr, chamber_id: string, allocator: runtime.Allocator) -> (objects: []core.Object, ok: bool) {
	store := (^Store)(user_data)

	if !safe_segment(chamber_id) {
		return nil, false
	}

	db_path, db_path_err := filepath.join({store.chambers_path, chamber_id, CHAMBER_DB_FILE}, context.temp_allocator)
	if db_path_err != nil {
		return nil, false
	}

	return read_objects(db_path, allocator, store.read_busy_timeout_ms)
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

	if !safe_segment(chamber.id) {
		return .failed
	}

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
