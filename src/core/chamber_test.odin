package core

import "core:strings"
import "core:testing"

Storage_Double :: struct {
	existing: int,
	created:  [dynamic]string,
	taken:    int,
}

double_count :: proc(user_data: rawptr) -> (int, bool) {
	return (^Storage_Double)(user_data).existing, true
}

double_create :: proc(user_data: rawptr, id: string) -> Chamber_Creation {
	double := (^Storage_Double)(user_data)

	if double.taken > 0 {
		double.taken -= 1
		return .id_taken
	}

	append(&double.created, strings.clone(id, context.temp_allocator))

	return .created
}

fixed_random :: proc(buffer: []byte) {
	for &value, index in buffer {
		value = byte(index % 200)
	}
}

test_chambers :: proc(double: ^Storage_Double, limit: int) -> Chambers {
	double.created = make([dynamic]string, context.temp_allocator)

	chambers: Chambers
	chambers_init(&chambers, {double, double_count, double_create}, Quotas{chambers = limit}, fixed_random)

	return chambers
}

@(test)
creation_returns_id_and_obol_from_the_alphabet :: proc(t: ^testing.T) {
	double: Storage_Double
	chambers := test_chambers(&double, 10)

	created, rejection := create_chamber(&chambers, context.temp_allocator)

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

	_, first := create_chamber(&chambers, context.temp_allocator)
	_, second := create_chamber(&chambers, context.temp_allocator)

	testing.expect_value(t, first, Rejection.none)
	testing.expect_value(t, second, Rejection.chamber_limit)
}

@(test)
taken_ids_are_retried :: proc(t: ^testing.T) {
	double := Storage_Double{taken = 2}
	chambers := test_chambers(&double, 10)

	_, rejection := create_chamber(&chambers, context.temp_allocator)

	testing.expect_value(t, rejection, Rejection.none)
	testing.expect_value(t, len(double.created), 1)
}
