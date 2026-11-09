package core

CODE_ALPHABET :: "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
CHAMBER_ID_LENGTH :: 8
OBOL_LENGTH :: 9
MAX_ID_ATTEMPTS :: 8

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

Storage_Port :: struct {
	user_data:      rawptr,
	count_chambers: proc(user_data: rawptr) -> (count: int, ok: bool),
	create_chamber: proc(user_data: rawptr, id: string) -> Chamber_Creation,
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

create_chamber :: proc(chambers: ^Chambers, allocator := context.allocator) -> (created: Created_Chamber, rejection: Rejection) {
	if chambers.count >= chambers.quotas.chambers {
		return {}, .chamber_limit
	}

	for _ in 0 ..< MAX_ID_ATTEMPTS {
		id := random_code(chambers.random_bytes, CHAMBER_ID_LENGTH, allocator)

		switch chambers.storage.create_chamber(chambers.storage.user_data, id) {
		case .created:
			chambers.count += 1
			return {id, random_code(chambers.random_bytes, OBOL_LENGTH, allocator)}, .none

		case .id_taken:
			delete(id, allocator)

		case .failed:
			delete(id, allocator)
			return {}, .storage_failed
		}
	}

	return {}, .storage_failed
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
