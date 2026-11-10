package core

import "base:runtime"
import "core:crypto"
import "core:crypto/sha2"
import "core:strings"
import "core:sync"
import "core:time"
import "core:unicode/utf8"

CODE_ALPHABET :: "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
CHAMBER_ID_LENGTH :: 8
OBOL_LENGTH :: 9
OBOL_SALT_LENGTH :: 16
MAX_ID_ATTEMPTS :: 8
DEFAULT_CHAMBER_NAME :: "Untitled chamber"
MAX_CHAMBER_NAME_LENGTH :: 120
MAX_DISPLAY_NAME_LENGTH :: 40
CLIENT_ID_LENGTH :: 24
DEFAULT_GRID_PERIOD :: 10.0

Quotas :: struct {
	objects_per_chamber:     int,
	op_payload_bytes:        int,
	image_bytes:             int,
	chamber_images_bytes:    int,
	subscribers_per_chamber: int,
	chambers:                int,
}

Random_Bytes :: #type proc(buffer: []byte)

Chamber_Creation :: enum {
	created,
	id_taken,
	failed,
}

Chamber_Load :: enum {
	loaded,
	unknown,
	failed,
}

Obol_Salt :: [OBOL_SALT_LENGTH]byte
Obol_Hash :: [sha2.DIGEST_SIZE_256]byte

Chamber_Meta :: struct {
	name:        string,
	grid_period: f64,
}

Stored_Chamber :: struct {
	id:        string,
	meta:      Chamber_Meta,
	seq:       i64,
	obol_hash: Obol_Hash,
	salt:      Obol_Salt,
}

Storage_Port :: struct {
	user_data:      rawptr,
	count_chambers: proc(user_data: rawptr) -> (count: int, ok: bool),
	create_chamber: proc(user_data: rawptr, chamber: Stored_Chamber) -> Chamber_Creation,
	load_chamber:   proc(user_data: rawptr, id: string, allocator: runtime.Allocator) -> (chamber: Stored_Chamber, outcome: Chamber_Load),
	// The chamber's ops applied at or after `since`, oldest first.
	load_applied_ops: proc(user_data: rawptr, chamber_id: string, since: time.Time, allocator: runtime.Allocator) -> (applied: []Applied_Op_Id, ok: bool),
	load_objects:   proc(user_data: rawptr, chamber_id: string, allocator: runtime.Allocator) -> (objects: []Object, ok: bool),
	append_op:      proc(user_data: rawptr, chamber_id: string, applied: Op_Applied, change: Projection_Change),
	request_flush:  proc(user_data: rawptr),
	write_image:    proc(user_data: rawptr, chamber_id: string, file: string, content: []byte, chamber_limit: int) -> Image_Write,
	open_image:       proc(user_data: rawptr, chamber_id: string, file: string) -> (reader: Image_Reader, size: int, outcome: Image_Read),
	read_image_chunk: proc(reader: Image_Reader, buffer: []byte) -> (count: int, ok: bool),
	close_image:      proc(reader: Image_Reader),
	// Whether ops appended for the chamber are still waiting to be written or reported lost.
	has_unwritten_ops: proc(user_data: rawptr, chamber_id: string) -> bool,
}

// `mutex` guards `count` and `loaded`. A thread holding it never waits for a chamber's lock, so
// no chamber can keep the others from being found.
Chambers :: struct {
	mutex:        sync.Mutex,
	storage:      Storage_Port,
	quotas:       Quotas,
	random_bytes: Random_Bytes,
	residency:    Residency,
	count:        int,
	loaded:       map[string]^Chamber,
	allocator:    runtime.Allocator,
}

Created_Chamber :: struct {
	id:   string,
	obol: string,
}

Client :: struct {
	chamber_id: string,
	client_id:  string,
	name:       string,
}

Rejection :: enum {
	none,
	invalid_name,
	chamber_limit,
	storage_failed,
}

Join_Rejection :: enum {
	none,
	invalid_obol,
	invalid_display_name,
}

chambers_init :: proc(chambers: ^Chambers, storage: Storage_Port, quotas: Quotas, random_bytes: Random_Bytes, residency: Residency, allocator := context.allocator) -> (ok: bool) {
	chambers^ = Chambers {
		storage      = storage,
		quotas       = quotas,
		random_bytes = random_bytes,
		residency    = residency,
		loaded       = make(map[string]^Chamber, allocator),
		allocator    = allocator,
	}

	chambers.count, ok = storage.count_chambers(storage.user_data)

	return ok
}

create_chamber :: proc(chambers: ^Chambers, name: Maybe(string) = nil, allocator := context.allocator) -> (created: Created_Chamber, rejection: Rejection) {
	resolved_name, name_ok := resolve_chamber_name(name)
	if !name_ok {
		return {}, .invalid_name
	}

	if !reserve_chamber(chambers) {
		return {}, .chamber_limit
	}

	obol := random_code(chambers.random_bytes, OBOL_LENGTH, allocator)
	chamber := Stored_Chamber {
		meta = Chamber_Meta{name = resolved_name, grid_period = DEFAULT_GRID_PERIOD},
	}
	chambers.random_bytes(chamber.salt[:])
	chamber.obol_hash = hash_obol(obol, chamber.salt)

	for _ in 0 ..< MAX_ID_ATTEMPTS {
		chamber.id = random_code(chambers.random_bytes, CHAMBER_ID_LENGTH, allocator)

		switch chambers.storage.create_chamber(chambers.storage.user_data, chamber) {
		case .created:
			return {chamber.id, obol}, .none

		case .id_taken:
			delete(chamber.id, allocator)

		case .failed:
			delete(chamber.id, allocator)
			delete(obol, allocator)
			give_back_chamber(chambers)
			return {}, .storage_failed
		}
	}

	delete(obol, allocator)
	give_back_chamber(chambers)

	return {}, .storage_failed
}

// Counts the chamber before storage creates it, so creations racing for the last place under
// the limit cannot all take it.
@(private = "file")
reserve_chamber :: proc(chambers: ^Chambers) -> bool {
	sync.lock(&chambers.mutex)
	defer sync.unlock(&chambers.mutex)

	if chambers.count >= chambers.quotas.chambers {
		return false
	}

	chambers.count += 1

	return true
}

@(private = "file")
give_back_chamber :: proc(chambers: ^Chambers) {
	sync.lock(&chambers.mutex)
	defer sync.unlock(&chambers.mutex)

	chambers.count -= 1
}

find_chamber :: proc(chambers: ^Chambers, id: string, allocator := context.allocator) -> (chamber: Stored_Chamber, outcome: Chamber_Load) {
	canonical, valid := canonical_code(id, CHAMBER_ID_LENGTH, context.temp_allocator)
	if !valid {
		return {}, .unknown
	}

	if loaded, hit := pin_loaded(chambers, canonical); hit {
		sync.lock(&loaded.mutex)
		live := loaded.load_state == .live
		if live {
			touch_chamber(chambers, loaded)
			chamber = copy_stored(loaded.stored, allocator)
		}
		sync.unlock(&loaded.mutex)
		unpin(chambers, loaded)

		if live {
			return chamber, .loaded
		}
	}

	return chambers.storage.load_chamber(chambers.storage.user_data, canonical, allocator)
}

authenticate :: proc(chamber: Stored_Chamber, obol: string) -> (ok: bool) {
	canonical := canonical_code(obol, OBOL_LENGTH, context.temp_allocator) or_return

	presented, stored := hash_obol(canonical, chamber.salt), chamber.obol_hash

	return crypto.compare_constant_time(presented[:], stored[:]) == 1
}

join_chamber :: proc(chambers: ^Chambers, chamber: Stored_Chamber, name: string, obol: string, allocator := context.allocator) -> (client: Client, rejection: Join_Rejection) {
	if !authenticate(chamber, obol) {
		return {}, .invalid_obol
	}

	display_name, name_ok := trimmed_within(name, MAX_DISPLAY_NAME_LENGTH)
	if !name_ok {
		return {}, .invalid_display_name
	}

	return Client{chamber.id, random_code(chambers.random_bytes, CLIENT_ID_LENGTH, allocator), display_name}, .none
}

hash_obol :: proc(obol: string, salt: Obol_Salt) -> (hash: Obol_Hash) {
	salt := salt

	digest: sha2.Context_256
	sha2.init_256(&digest)
	sha2.update(&digest, salt[:])
	sha2.update(&digest, transmute([]byte)obol)
	sha2.final(&digest, hash[:])

	return hash
}

@(private = "file")
resolve_chamber_name :: proc(name: Maybe(string)) -> (resolved: string, ok: bool) {
	supplied, given := name.?
	if !given {
		return DEFAULT_CHAMBER_NAME, true
	}

	return trimmed_within(supplied, MAX_CHAMBER_NAME_LENGTH)
}

@(private)
trimmed_within :: proc(text: string, limit: int) -> (trimmed: string, ok: bool) {
	trimmed = strings.trim_space(text)
	length := utf8.rune_count_in_string(trimmed)

	return trimmed, 1 <= length && length <= limit
}

@(private = "file")
canonical_code :: proc(code: string, length: int, allocator := context.allocator) -> (canonical: string, ok: bool) {
	if len(code) != length {
		return "", false
	}

	buffer := make([]byte, length, allocator)

	for character, index in transmute([]byte)code {
		buffer[index] = character - ('a' - 'A') if 'a' <= character && character <= 'z' else character

		if strings.index_byte(CODE_ALPHABET, buffer[index]) < 0 {
			return "", false
		}
	}

	return string(buffer), true
}

@(private = "file")
random_code :: proc(random_bytes: Random_Bytes, length: int, allocator := context.allocator) -> string {
	alphabet := CODE_ALPHABET
	unbiased_limit := 256 - 256 % len(alphabet)
	code := make([]byte, length, allocator)
	filled := 0

	for filled < length {
		pool: [32]byte
		random_bytes(pool[:])

		for candidate in pool {
			if filled < length && int(candidate) < unbiased_limit {
				code[filled] = alphabet[int(candidate) % len(alphabet)]
				filled += 1
			}
		}
	}

	return string(code)
}
