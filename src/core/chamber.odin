package core

import "core:crypto/sha2"
import "core:strings"
import "core:unicode/utf8"

CODE_ALPHABET :: "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
CHAMBER_ID_LENGTH :: 8
OBOL_LENGTH :: 9
OBOL_SALT_LENGTH :: 16
MAX_ID_ATTEMPTS :: 8
DEFAULT_CHAMBER_NAME :: "Untitled chamber"
MAX_CHAMBER_NAME_LENGTH :: 120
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

Obol_Salt :: [OBOL_SALT_LENGTH]byte
Obol_Hash :: [sha2.DIGEST_SIZE_256]byte

Chamber_Meta :: struct {
	name:        string,
	grid_period: f64,
}

Stored_Chamber :: struct {
	id:        string,
	meta:      Chamber_Meta,
	obol_hash: Obol_Hash,
	salt:      Obol_Salt,
}

Storage_Port :: struct {
	user_data:      rawptr,
	count_chambers: proc(user_data: rawptr) -> (count: int, ok: bool),
	create_chamber: proc(user_data: rawptr, chamber: Stored_Chamber) -> Chamber_Creation,
}

Chambers :: struct {
	storage:      Storage_Port,
	quotas:       Quotas,
	random_bytes: Random_Bytes,
	count:        int,
}

Created_Chamber :: struct {
	id:   string,
	obol: string,
}

Rejection :: enum {
	none,
	invalid_name,
	chamber_limit,
	storage_failed,
}

chambers_init :: proc(chambers: ^Chambers, storage: Storage_Port, quotas: Quotas, random_bytes: Random_Bytes) -> (ok: bool) {
	chambers^ = Chambers {
		storage      = storage,
		quotas       = quotas,
		random_bytes = random_bytes,
	}

	chambers.count, ok = storage.count_chambers(storage.user_data)

	return ok
}

create_chamber :: proc(chambers: ^Chambers, name: Maybe(string) = nil, allocator := context.allocator) -> (created: Created_Chamber, rejection: Rejection) {
	resolved_name, name_ok := resolve_chamber_name(name)
	if !name_ok {
		return {}, .invalid_name
	}

	if chambers.count >= chambers.quotas.chambers {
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
			chambers.count += 1
			return {chamber.id, obol}, .none

		case .id_taken:
			delete(chamber.id, allocator)

		case .failed:
			delete(chamber.id, allocator)
			delete(obol, allocator)
			return {}, .storage_failed
		}
	}

	delete(obol, allocator)

	return {}, .storage_failed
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

	resolved = strings.trim_space(supplied)
	length := utf8.rune_count_in_string(resolved)

	return resolved, 1 <= length && length <= MAX_CHAMBER_NAME_LENGTH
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
