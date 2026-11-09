package web

import "core:strings"
import "core:testing"

@(test)
a_request_without_framing_headers_is_accepted :: proc(t: ^testing.T) {
	testing.expect(t, request_framing_is_valid(nil, nil))
}

@(test)
plain_digit_lengths_are_accepted :: proc(t: ^testing.T) {
	for length in ([]string{"0", "5", "007", "65536", "10485760", "1073741824"}) {
		testing.expectf(t, request_framing_is_valid(nil, length), "%q was refused", length)
	}
}

@(test)
leading_zeros_do_not_count_against_the_range :: proc(t: ^testing.T) {
	length := strings.concatenate({strings.repeat("0", 5000, context.temp_allocator), "5"}, context.temp_allocator)

	testing.expect(t, request_framing_is_valid(nil, length))
}

@(test)
any_transfer_encoding_is_refused :: proc(t: ^testing.T) {
	for encoding in ([]string{"chunked", "Chunked", "gzip, chunked", "identity", "gzip", ""}) {
		testing.expectf(t, !request_framing_is_valid(encoding, nil), "%q was accepted", encoding)
	}
}

@(test)
a_transfer_encoding_is_refused_beside_a_valid_length :: proc(t: ^testing.T) {
	testing.expect(t, !request_framing_is_valid("chunked", "5"))
}

@(test)
signed_lengths_are_refused :: proc(t: ^testing.T) {
	for length in ([]string{"-1", "-0", "+5", "-", "+"}) {
		testing.expectf(t, !request_framing_is_valid(nil, length), "%q was accepted", length)
	}
}

@(test)
an_empty_length_is_refused :: proc(t: ^testing.T) {
	testing.expect(t, !request_framing_is_valid(nil, ""))
}

@(test)
lengths_past_the_range_are_refused :: proc(t: ^testing.T) {
	for length in ([]string{"1073741825", "9223372036854775807", "9223372036854775808", "18446744073709551615", "99999999999999999999999"}) {
		testing.expectf(t, !request_framing_is_valid(nil, length), "%q was accepted", length)
	}
}

@(test)
whitespace_padded_lengths_are_refused :: proc(t: ^testing.T) {
	for length in ([]string{" 5", "5 ", "\t5", "5\t", "1 0", " "}) {
		testing.expectf(t, !request_framing_is_valid(nil, length), "%q was accepted", length)
	}
}

@(test)
comma_joined_lengths_are_refused :: proc(t: ^testing.T) {
	for length in ([]string{"5, 5", "5,5", ",", "5,"}) {
		testing.expectf(t, !request_framing_is_valid(nil, length), "%q was accepted", length)
	}
}

@(test)
lengths_the_library_parser_would_tolerate_are_refused :: proc(t: ^testing.T) {
	for length in ([]string{"1_0", "0x10", "5abc", "٣", "5\x00"}) {
		testing.expectf(t, !request_framing_is_valid(nil, length), "%q was accepted", length)
	}
}
