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
OBOL_SECRET_LENGTH :: 9
OBOL_LENGTH :: CHAMBER_ID_LENGTH + OBOL_SECRET_LENGTH
OBOL_SEPARATOR :: "-"
OBOL_SALT_LENGTH :: 16
MAX_ID_ATTEMPTS :: 8
DEFAULT_CHAMBER_NAME :: "Untitled chamber"
MAX_CHAMBER_NAME_LENGTH :: 120
MAX_DISPLAY_NAME_LENGTH :: 40
CLIENT_ID_LENGTH :: 24
LOST_SOUL_PREFIX :: "Lost soul #"
LOST_SOUL_SUFFIX_LENGTH :: 4

Random_Bytes :: #type proc(buffer: []byte)

Clock :: #type proc "contextless" () -> time.Time

Activity :: enum {
	chamber_created,
	member_joined,
	obol_rejected,
	member_present,
	member_absent,
	member_renamed,
}

// Tells the operator what happened in a chamber. `chamber_id` is empty for a refused obol that
// names no chamber, and `member` is empty for activity that concerns no member. A rename carries
// the new name in `member` and the one it replaces in `previous_name`, which is otherwise empty.
// It runs on the thread that acted, at times with the chamber held, so it must neither block for
// long nor call back into the core.
Activity_Report :: #type proc(activity: Activity, chamber_id: string, member: Peer, previous_name: string)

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

// A nil scale is unset ([SCALE-2]).
Chamber_Meta :: struct {
	name:         string,
	skull:        bool,
	square_scale: Maybe(Scale),
	hex_scale:    Maybe(Scale),
}

clone_meta :: proc(meta: Chamber_Meta, allocator: runtime.Allocator) -> Chamber_Meta {
	return Chamber_Meta {
		name = strings.clone(meta.name, allocator),
		skull = meta.skull,
		square_scale = clone_scale(meta.square_scale, allocator),
		hex_scale = clone_scale(meta.hex_scale, allocator),
	}
}

free_meta :: proc(meta: Chamber_Meta, allocator: runtime.Allocator) {
	delete(meta.name, allocator)
	free_scale(meta.square_scale, allocator)
	free_scale(meta.hex_scale, allocator)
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
	append_op:      proc(user_data: rawptr, chamber_id: string, applied: Op_Applied, applied_at: time.Time, change: Projection_Change),
	request_flush:  proc(user_data: rawptr),
	write_image:    proc(user_data: rawptr, chamber_id: string, file: string, content: []byte, chamber_limit: int) -> Image_Write,
	open_image:       proc(user_data: rawptr, chamber_id: string, file: string) -> (reader: Image_Reader, size: int, outcome: Image_Read),
	read_image_chunk: proc(reader: Image_Reader, buffer: []byte) -> (count: int, ok: bool),
	close_image:      proc(reader: Image_Reader),
	// Whether ops appended for the chamber are still waiting to be written or reported lost, or
	// storage still lacks the chamber's full state.
	has_unwritten_ops: proc(user_data: rawptr, chamber_id: string) -> bool,
	// The chambers whose full state storage wants ([PER-2c]); the core hands each one over.
	wanted_full_states: proc(user_data: rawptr, allocator: runtime.Allocator) -> []string,
	// Storage renders what it keeps of the state before this returns, as it does with ops.
	hand_full_state: proc(user_data: rawptr, state: Full_State),
}

// `mutex` guards `count` and `loaded`. A thread holding it never waits for a chamber's lock, so
// no chamber can keep the others from being found.
Chambers :: struct {
	mutex:        sync.Mutex,
	storage:      Storage_Port,
	quotas:       Quotas,
	random_bytes: Random_Bytes,
	clock:        Clock,
	residency:    Residency,
	report:       Activity_Report,
	renderer:     Event_Renderer,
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

Creation_Rejection :: enum {
	none,
	invalid_name,
	chamber_limit,
	invalid_danake,
	storage_failed,
}

Join_Rejection :: enum {
	none,
	invalid_obol,
	unknown_chamber,
	storage_failed,
}

Rename_Rejection :: enum {
	none,
	invalid_display_name,
	name_taken,
}

// A submitted obol in canonical form: the chamber id it names and the secret that opens it.
Obol :: struct {
	chamber_id: string,
	secret:     string,
}

chambers_init :: proc(chambers: ^Chambers, storage: Storage_Port, quotas: Quotas, random_bytes: Random_Bytes, clock: Clock, residency: Residency, allocator := context.allocator, report: Activity_Report = nil) -> (ok: bool) {
	chambers^ = Chambers {
		storage      = storage,
		quotas       = quotas,
		random_bytes = random_bytes,
		clock        = clock,
		residency    = residency,
		report       = report,
		loaded       = make(map[string]^Chamber, allocator),
		allocator    = allocator,
	}

	chambers.count, ok = storage.count_chambers(storage.user_data)

	return ok
}

create_chamber :: proc(chambers: ^Chambers, name: Maybe(string) = nil, allocator := context.allocator) -> (created: Created_Chamber, rejection: Creation_Rejection) {
	resolved_name, name_ok := resolve_chamber_name(name)
	if !name_ok {
		return {}, .invalid_name
	}

	if !reserve_chamber(chambers) {
		return {}, .chamber_limit
	}

	secret := random_code(chambers.random_bytes, OBOL_SECRET_LENGTH, context.temp_allocator)
	chamber := Stored_Chamber {
		meta = Chamber_Meta{name = resolved_name, skull = false},
	}
	chambers.random_bytes(chamber.salt[:])
	chamber.obol_hash = hash_obol(secret, chamber.salt)

	for _ in 0 ..< MAX_ID_ATTEMPTS {
		chamber.id = random_code(chambers.random_bytes, CHAMBER_ID_LENGTH, allocator)

		switch chambers.storage.create_chamber(chambers.storage.user_data, chamber) {
		case .created:
			report_activity(chambers, .chamber_created, chamber.id)
			return {chamber.id, strings.concatenate({chamber.id, OBOL_SEPARATOR, secret}, allocator)}, .none

		case .id_taken:
			delete(chamber.id, allocator)

		case .failed:
			delete(chamber.id, allocator)
			give_back_chamber(chambers)
			return {}, .storage_failed
		}
	}

	give_back_chamber(chambers)

	return {}, .storage_failed
}

// Counts the chamber before storage creates it, so creations racing for the last place under
// the limit cannot all take it.
@(private = "file")
reserve_chamber :: proc(chambers: ^Chambers) -> bool {
	sync.lock(&chambers.mutex)
	defer sync.unlock(&chambers.mutex)

	if chamber_quota_reached(chambers) {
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

// Case, hyphens and whitespace are ignored, so an obol read aloud or regrouped still parses.
parse_obol :: proc(written: string, allocator := context.allocator) -> (obol: Obol, ok: bool) {
	compact := strings.builder_make(context.temp_allocator)

	for character in written {
		if character != '-' && !strings.is_space(character) {
			strings.write_rune(&compact, character)
		}
	}

	canonical := canonical_code(strings.to_string(compact), OBOL_LENGTH, allocator) or_return

	return Obol{canonical[:CHAMBER_ID_LENGTH], canonical[CHAMBER_ID_LENGTH:]}, true
}

authenticate :: proc(chamber: Stored_Chamber, secret: string) -> (ok: bool) {
	canonical := canonical_code(secret, OBOL_SECRET_LENGTH, context.temp_allocator) or_return

	presented, stored := hash_obol(canonical, chamber.salt), chamber.obol_hash

	return crypto.compare_constant_time(presented[:], stored[:]) == 1
}

// A malformed obol, one naming no chamber, one with a wrong secret, and one for a chamber
// other than the expected one are refused alike. Only an expected chamber that does not
// exist is told apart, since it names a chamber of its own rather than the obol's.
join_chamber :: proc(chambers: ^Chambers, written_obol: string, expected_chamber_id: Maybe(string) = nil, allocator := context.allocator) -> (client: Client, rejection: Join_Rejection) {
	chamber: Stored_Chamber
	chamber, rejection = admitting_chamber(chambers, written_obol, expected_chamber_id)

	if rejection == .invalid_obol {
		report_activity(chambers, .obol_rejected, chamber.id)
	}

	if rejection != .none {
		return {}, rejection
	}

	client = Client {
		chamber_id = strings.clone(chamber.id, allocator),
		client_id  = random_code(chambers.random_bytes, CLIENT_ID_LENGTH, allocator),
		name       = lost_soul_name(chambers, chamber.id, allocator),
	}
	report_activity(chambers, .member_joined, client.chamber_id, Peer{client.client_id, client.name})

	return client, .none
}

// The chamber the obol opens. A refusal with `invalid_obol` still names the chamber it was
// refused for, when there is one: the expected chamber, or else the existing one a well-formed
// obol names.
@(private = "file")
admitting_chamber :: proc(chambers: ^Chambers, written_obol: string, expected_chamber_id: Maybe(string)) -> (chamber: Stored_Chamber, rejection: Join_Rejection) {
	expected: Maybe(Stored_Chamber)
	if id, scoped := expected_chamber_id.?; scoped {
		expected = find_join_chamber(chambers, id, .unknown_chamber) or_return
	}

	obol, parsed := parse_obol(written_obol, context.temp_allocator)
	if !parsed {
		return expected.? or_else {}, .invalid_obol
	}

	if scoped_chamber, scoped := expected.?; scoped {
		chamber = scoped_chamber

		if scoped_chamber.id != obol.chamber_id {
			return chamber, .invalid_obol
		}
	} else {
		chamber = find_join_chamber(chambers, obol.chamber_id, .invalid_obol) or_return
	}

	if !authenticate(chamber, obol.secret) {
		return chamber, .invalid_obol
	}

	return chamber, .none
}

@(private)
report_activity :: proc(chambers: ^Chambers, activity: Activity, chamber_id: string, member := Peer{}, previous_name := "") {
	if chambers.report != nil {
		chambers.report(activity, chamber_id, member, previous_name)
	}
}

@(private = "file")
find_join_chamber :: proc(chambers: ^Chambers, id: string, when_unknown: Join_Rejection) -> (chamber: Stored_Chamber, rejection: Join_Rejection) {
	found, outcome := find_chamber(chambers, id, context.temp_allocator)

	switch outcome {
	case .loaded:
		return found, .none

	case .unknown:
		return {}, when_unknown

	case .failed:
		return {}, .storage_failed
	}

	return {}, .storage_failed
}

// Updates the name a connected member is listed under and announces it to every connection;
// the caller re-issues the session that carries it. Only connected members hold a name, so a
// chamber that is not in memory has none taken.
rename_member :: proc(chambers: ^Chambers, client: Client, name: string, allocator := context.allocator) -> (renamed: Client, rejection: Rename_Rejection) {
	display_name, name_ok := trimmed_within(name, MAX_DISPLAY_NAME_LENGTH)
	if !name_ok {
		return {}, .invalid_display_name
	}

	renamed = Client{client.chamber_id, client.client_id, display_name}

	if loaded, hit := pin_loaded(chambers, client.chamber_id); hit {
		sync.lock(&loaded.mutex)
		if loaded.load_state == .live {
			if is_name_held_by_another(loaded, display_name, client.client_id) {
				rejection = .name_taken
			} else {
				rename_connected(chambers, loaded, renamed)
			}
		}
		sync.unlock(&loaded.mutex)
		unpin(chambers, loaded)
	}

	if rejection != .none {
		return {}, rejection
	}

	report_activity(chambers, .member_renamed, client.chamber_id, Peer{client.client_id, display_name}, client.name)

	renamed.name = strings.clone(display_name, allocator)

	return renamed, .none
}

@(private = "file")
lost_soul_name :: proc(chambers: ^Chambers, chamber_id: string, allocator: runtime.Allocator) -> string {
	if loaded, hit := pin_loaded(chambers, chamber_id); hit {
		sync.lock(&loaded.mutex)
		defer {
			sync.unlock(&loaded.mutex)
			unpin(chambers, loaded)
		}

		if loaded.load_state == .live {
			return draw_lost_soul(chambers.random_bytes, loaded, allocator)
		}
	}

	return draw_lost_soul(chambers.random_bytes, nil, allocator)
}

// The caller holds the chamber, if any; a draw is repeated while a connected member holds it.
@(private)
draw_lost_soul :: proc(random_bytes: Random_Bytes, chamber: ^Chamber, allocator: runtime.Allocator) -> string {
	for {
		suffix := random_code(random_bytes, LOST_SOUL_SUFFIX_LENGTH, context.temp_allocator)
		candidate := strings.concatenate({LOST_SOUL_PREFIX, suffix}, context.temp_allocator)

		if chamber == nil || !is_name_held_by_another(chamber, candidate, "") {
			return strings.clone(candidate, allocator)
		}
	}
}

// Names compare ignoring case ([CHAM-5b]); the member's own entry does not count.
@(private)
is_name_held_by_another :: proc(chamber: ^Chamber, name: string, client_id: string) -> bool {
	for connected in chamber.connected {
		if connected.client_id != client_id && strings.equal_fold(connected.name, name) {
			return true
		}
	}

	return false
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

	return trimmed, 1 <= length && length <= limit && !has_control_character(trimmed, false)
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

// A code of `length` characters drawn evenly from the alphabet of chamber ids ([CHAM-2]).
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
