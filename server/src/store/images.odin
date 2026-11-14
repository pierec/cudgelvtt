package store

import "core:hash"
import "core:os"
import "core:path/filepath"
import "core:strings"
import "core:sync"

import "../core"

IMAGES_DIRECTORY :: "images"
IMAGE_STAGING_PREFIX :: ".staging-"
IMAGE_WRITE_LOCKS :: 64

@(private)
write_image :: proc(user_data: rawptr, chamber_id: string, file: string, content: []byte, chamber_limit: int) -> core.Image_Write {
	store := (^Store)(user_data)

	if !safe_segment(file) {
		return .failed
	}

	directory, directory_ok := images_directory(store, chamber_id)
	if !directory_ok {
		return .failed
	}

	path, path_err := filepath.join({directory, file}, context.temp_allocator)
	if path_err != nil {
		return .failed
	}

	writes := image_write_lock(store, chamber_id)
	sync.lock(writes)
	defer sync.unlock(writes)

	if os.exists(path) {
		return .stored
	}

	stored_bytes, counted := stored_image_bytes(directory)
	if !counted {
		return .failed
	}

	if stored_bytes + len(content) > chamber_limit {
		return .quota_exceeded
	}

	if !publish_image(directory, path, file, content) {
		return .failed
	}

	return .stored
}

@(private)
open_image :: proc(user_data: rawptr, chamber_id: string, file: string) -> (reader: core.Image_Reader, size: int, outcome: core.Image_Read) {
	store := (^Store)(user_data)

	if !safe_segment(file) {
		return nil, 0, .failed
	}

	directory, directory_ok := images_directory(store, chamber_id)
	if !directory_ok {
		return nil, 0, .failed
	}

	path, path_err := filepath.join({directory, file}, context.temp_allocator)
	if path_err != nil {
		return nil, 0, .failed
	}

	handle, open_err := os.open(path)
	if open_err == os.General_Error.Not_Exist {
		return nil, 0, .missing
	}
	if open_err != nil {
		return nil, 0, .failed
	}

	length, size_err := os.file_size(handle)
	if size_err != nil {
		os.close(handle)
		return nil, 0, .failed
	}

	return core.Image_Reader(handle), int(length), .found
}

@(private)
read_image_chunk :: proc(reader: core.Image_Reader, buffer: []byte) -> (count: int, ok: bool) {
	read, err := os.read((^os.File)(reader), buffer)

	return read, err == nil && read > 0
}

@(private)
close_image :: proc(reader: core.Image_Reader) {
	os.close((^os.File)(reader))
}

@(private = "file")
images_directory :: proc(store: ^Store, chamber_id: string) -> (directory: string, ok: bool) {
	if !safe_segment(chamber_id) {
		return "", false
	}

	path, err := filepath.join({store.chambers_path, chamber_id, IMAGES_DIRECTORY}, context.temp_allocator)

	return path, err == nil
}

// Uploads to one chamber take turns, so two of them cannot both pass the limit check and together
// exceed it, nor share a staging file. The locks are shared out by chamber id, so chambers only
// rarely wait on each other.
@(private = "file")
image_write_lock :: proc(store: ^Store, chamber_id: string) -> ^sync.Mutex {
	return &store.image_writes[hash.fnv32a(transmute([]byte)chamber_id) % IMAGE_WRITE_LOCKS]
}

@(private = "file")
stored_image_bytes :: proc(directory: string) -> (total: int, ok: bool) {
	entries, err := os.read_all_directory_by_path(directory, context.temp_allocator)
	if err == os.General_Error.Not_Exist {
		return 0, true
	}
	if err != nil {
		return 0, false
	}

	for entry in entries {
		if entry.type == .Regular && !strings.has_prefix(entry.name, IMAGE_STAGING_PREFIX) {
			total += int(entry.size)
		}
	}

	return total, true
}

@(private = "file")
publish_image :: proc(directory: string, path: string, file: string, content: []byte) -> bool {
	make_err := os.make_directory_all(directory)
	if make_err != nil && make_err != os.General_Error.Exist {
		return false
	}

	staging, staging_err := filepath.join({directory, strings.concatenate({IMAGE_STAGING_PREFIX, file}, context.temp_allocator)}, context.temp_allocator)
	if staging_err != nil {
		return false
	}

	os.remove(staging)

	handle, open_err := os.open(staging, {.Write, .Create, .Excl}, OWNER_ONLY)
	if open_err != nil {
		return false
	}

	written, write_err := os.write(handle, content)
	sync_err := os.sync(handle)
	close_err := os.close(handle)

	if write_err != nil || written != len(content) || sync_err != nil || close_err != nil {
		os.remove(staging)
		return false
	}

	if os.rename(staging, path) != nil {
		os.remove(staging)
		return false
	}

	return true
}
