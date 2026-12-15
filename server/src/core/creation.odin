package core

import "core:crypto"
import "core:crypto/sha2"
import "core:strings"
import "core:unicode/utf8"

MIN_DANAKE_LENGTH :: 8

// Who may open a chamber: anyone, or one who holds the operator's danake ([CONF-8]).
Creation_Mode :: enum {
	free,
	danake,
}

Danake_Digest :: [sha2.DIGEST_SIZE_256]byte

// Holds only the digest of the operator's danake, never the danake itself.
Creation_Gate :: struct {
	mode:   Creation_Mode,
	danake: Maybe(Danake_Digest),
}

creation_gate :: proc(mode: Creation_Mode, operator_danake: string) -> Creation_Gate {
	gate := Creation_Gate {
		mode = mode,
	}

	if canonical := canonical_danake(operator_danake, context.temp_allocator); canonical != "" {
		gate.danake = danake_digest(canonical)
	}

	return gate
}

// Whether an operator's danake is long enough to be set at all, and present when the mode needs it ([CONF-8b]).
operator_danake_valid :: proc(mode: Creation_Mode, operator_danake: string) -> bool {
	length := utf8.rune_count_in_string(canonical_danake(operator_danake, context.temp_allocator))

	if length == 0 {
		return mode == .free
	}

	return length >= MIN_DANAKE_LENGTH
}

// Opens a chamber when the gate lets the danake pass; a free gate ignores any danake ([CHAM-1g]).
create_gated_chamber :: proc(chambers: ^Chambers, gate: Creation_Gate, name: Maybe(string), written_danake: Maybe(string), allocator := context.allocator) -> (created: Created_Chamber, rejection: Creation_Rejection) {
	if gate.mode == .danake && !danake_matches(gate, written_danake) {
		return {}, .invalid_danake
	}

	return create_chamber(chambers, name, allocator)
}

// Case, hyphens and whitespace are ignored, as in an obol ([CHAM-1f]).
canonical_danake :: proc(written: string, allocator := context.allocator) -> string {
	compact := strings.builder_make(context.temp_allocator)

	for character in written {
		if character != '-' && !strings.is_space(character) {
			strings.write_rune(&compact, character)
		}
	}

	return strings.to_upper(strings.to_string(compact), allocator)
}

// Compared over digests in constant time, so the answer takes as long however much of a guess is right.
@(private = "file")
danake_matches :: proc(gate: Creation_Gate, written_danake: Maybe(string)) -> bool {
	expected, configured := gate.danake.?
	written, given := written_danake.?
	if !configured || !given {
		return false
	}

	presented := danake_digest(canonical_danake(written, context.temp_allocator))

	return crypto.compare_constant_time(presented[:], expected[:]) == 1
}

@(private = "file")
danake_digest :: proc(canonical: string) -> (digest: Danake_Digest) {
	hashing: sha2.Context_256
	sha2.init_256(&hashing)
	sha2.update(&hashing, transmute([]byte)canonical)
	sha2.final(&hashing, digest[:])

	return digest
}
