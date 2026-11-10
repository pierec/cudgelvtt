package json_number

import "core:encoding/json"
import "core:math/rand"
import "core:strconv"
import "core:testing"

@(private = "file")
Round_Trip_Case :: struct {
	value: f64,
	text:  string,
}

@(private = "file")
ROUND_TRIP_CASES := []Round_Trip_Case {
	{0.30000000000000004, "0.30000000000000004"},
	{1e-20, "1e-20"},
	{5e-324, "5e-324"},
	{1.7976931348623157e308, "1.7976931348623157e+308"},
	{0.5, "0.5"},
	{10, "10"},
	{2.2250738585072014e-308, "2.2250738585072014e-308"},
	{123456.78901234567, "123456.78901234567"},
	{-1.5, "-1.5"},
	{1e20, "100000000000000000000"},
	{1e21, "1e+21"},
	{0.000001, "0.000001"},
	{1e-7, "1e-7"},
}

@(test)
format_writes_the_shortest_text_that_parses_back :: proc(t: ^testing.T) {
	for entry in ROUND_TRIP_CASES {
		buffer: [32]byte
		text := format(buffer[:], entry.value)
		testing.expect_value(t, text, entry.text)

		parsed, ok := strconv.parse_f64(text)
		testing.expect(t, ok, text)
		testing.expect_value(t, transmute(u64)parsed, transmute(u64)entry.value)
	}
}

@(test)
format_writes_negative_zero_as_zero :: proc(t: ^testing.T) {
	buffer: [32]byte
	testing.expect_value(t, format(buffer[:], -0.0), "0")
	testing.expect_value(t, format(buffer[:], 0.0), "0")
}

@(test)
format_round_trips_arbitrary_finite_values :: proc(t: ^testing.T) {
	for _ in 0 ..< 10_000 {
		value := transmute(f64)rand.uint64()
		if value != value || value - value != 0 {
			continue
		}

		buffer: [32]byte
		text := format(buffer[:], value)
		parsed, ok := strconv.parse_f64(text)
		testing.expect(t, ok, text)
		if !testing.expect_value(t, parsed, value) {
			return
		}
	}
}

@(test)
marshal_writes_nested_f64_through_the_formatter :: proc(t: ^testing.T) {
	Nested :: struct {
		plain:   f64,
		maybe:   Maybe(f64),
		numbers: []f64,
	}

	encoded, error := json.marshal(Nested{0.30000000000000004, 1e-20, {10, 5e-324}}, allocator = context.temp_allocator)
	testing.expect_value(t, error, nil)
	testing.expect_value(t, string(encoded), `{"plain":0.30000000000000004,"maybe":1e-20,"numbers":[10,5e-324]}`)
}
