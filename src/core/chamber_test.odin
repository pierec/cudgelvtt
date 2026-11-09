package core

import "core:strings"
import "core:testing"

Storage_Double :: struct {
	existing: int,
	created:  [dynamic]Stored_Chamber,
	taken:    int,
}

double_count :: proc(user_data: rawptr) -> (int, bool) {
	return (^Storage_Double)(user_data).existing, true
}

double_create :: proc(user_data: rawptr, chamber: Stored_Chamber) -> Chamber_Creation {
	double := (^Storage_Double)(user_data)

	if double.taken > 0 {
		double.taken -= 1
		return .id_taken
	}

	append(&double.created, chamber)

	return .created
}

fixed_random :: proc(buffer: []byte) {
	for &value, index in buffer {
		value = byte(index % 200)
	}
}

test_chambers :: proc(double: ^Storage_Double, limit: int) -> Chambers {
	double.created = make([dynamic]Stored_Chamber, context.temp_allocator)

	chambers: Chambers
	chambers_init(&chambers, {double, double_count, double_create}, Quotas{chambers = limit}, fixed_random)

	return chambers
}

@(test)
creation_returns_id_and_obol_from_the_alphabet :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	created, rejection := create_chamber(&chambers, nil, context.temp_allocator)

	testing.expect_value(t, rejection, Rejection.none)
	testing.expect_value(t, len(created.id), CHAMBER_ID_LENGTH)
	testing.expect_value(t, len(created.obol), OBOL_LENGTH)

	for character in created.id {
		testing.expect(t, strings.contains_rune(CODE_ALPHABET, character))
	}
}

@(test)
chamber_limit_counts_existing_and_created :: proc(t: ^testing.T) {
	double := Storage_Double{existing = 1}
	chambers := test_chambers(&double, 2)

	_, first := create_chamber(&chambers, nil, context.temp_allocator)
	_, second := create_chamber(&chambers, nil, context.temp_allocator)

	testing.expect_value(t, first, Rejection.none)
	testing.expect_value(t, second, Rejection.chamber_limit)
}

@(test)
taken_ids_are_retried :: proc(t: ^testing.T) {
	double := Storage_Double{taken = 2}
	chambers := test_chambers(&double, 10)

	_, rejection := create_chamber(&chambers, nil, context.temp_allocator)

	testing.expect_value(t, rejection, Rejection.none)
	testing.expect_value(t, len(double.created), 1)
}

@(test)
an_omitted_name_gets_the_default :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	_, rejection := create_chamber(&chambers, nil, context.temp_allocator)

	testing.expect_value(t, rejection, Rejection.none)
	testing.expect_value(t, double.created[0].meta.name, DEFAULT_CHAMBER_NAME)
}

@(test)
a_supplied_name_is_stored_trimmed :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	_, rejection := create_chamber(&chambers, "  The Sunken Vault ", context.temp_allocator)

	testing.expect_value(t, rejection, Rejection.none)
	testing.expect_value(t, double.created[0].meta.name, "The Sunken Vault")
}

@(test)
name_length_is_counted_in_characters_after_trimming :: proc(t: ^testing.T) {
	cases := []struct {
		name:     string,
		expected: Rejection,
	} {
		{"", .invalid_name},
		{"   ", .invalid_name},
		{strings.repeat("x", 121, context.temp_allocator), .invalid_name},
		{strings.repeat("x", 120, context.temp_allocator), .none},
		{strings.repeat("é", 120, context.temp_allocator), .none},
		{strings.concatenate({"  ", strings.repeat("x", 120, context.temp_allocator), "  "}, context.temp_allocator), .none},
	}

	for test_case in cases {
		double: Storage_Double
		chambers := test_chambers(&double, 10)

		_, rejection := create_chamber(&chambers, test_case.name, context.temp_allocator)

		testing.expect_value(t, rejection, test_case.expected)
		testing.expect_value(t, len(double.created), 1 if test_case.expected == .none else 0)
	}
}

@(test)
storage_receives_a_salted_hash_of_the_obol :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	created, _ := create_chamber(&chambers, nil, context.temp_allocator)
	stored := double.created[0]

	testing.expect_value(t, stored.obol_hash, hash_obol(created.obol, stored.salt))
	testing.expect(t, stored.salt != Obol_Salt{})
	testing.expect(t, stored.obol_hash != hash_obol(created.obol, Obol_Salt{}))
}
