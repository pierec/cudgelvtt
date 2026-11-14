package web

import "core:math"
import "core:strconv"
import "core:strings"
import "core:unicode/utf8"

@(private = "file")
Json_Scanner :: struct {
	text: string,
	at:   int,
}

// A strict RFC 8259 reading of the body, run before the lenient core parser; nesting is
// already bounded by json_within_depth. An empty object key is refused because the core
// parser drops it silently, which would hide an unknown field from [OPS-10o].
json_is_strict :: proc(body: string) -> bool {
	scanner := Json_Scanner{text = body}

	scan_whitespace(&scanner)
	scan_value(&scanner) or_return
	scan_whitespace(&scanner)

	return scanner.at == len(body)
}

@(private = "file")
scan_whitespace :: proc(scanner: ^Json_Scanner) {
	for scanner.at < len(scanner.text) {
		switch scanner.text[scanner.at] {
		case ' ', '\t', '\n', '\r':
			scanner.at += 1

		case:
			return
		}
	}
}

@(private = "file")
scan_expect :: proc(scanner: ^Json_Scanner, expected: byte) -> bool {
	if scanner.at >= len(scanner.text) || scanner.text[scanner.at] != expected {
		return false
	}

	scanner.at += 1

	return true
}

@(private = "file")
scan_value :: proc(scanner: ^Json_Scanner) -> bool {
	if scanner.at >= len(scanner.text) {
		return false
	}

	switch scanner.text[scanner.at] {
	case '{':
		return scan_object(scanner)

	case '[':
		return scan_array(scanner)

	case '"':
		return scan_string(scanner)

	case 't':
		return scan_literal(scanner, "true")

	case 'f':
		return scan_literal(scanner, "false")

	case 'n':
		return scan_literal(scanner, "null")

	case:
		return scan_number(scanner)
	}
}

@(private = "file")
scan_literal :: proc(scanner: ^Json_Scanner, literal: string) -> bool {
	if !strings.has_prefix(scanner.text[scanner.at:], literal) {
		return false
	}

	scanner.at += len(literal)

	return true
}

@(private = "file")
scan_object :: proc(scanner: ^Json_Scanner) -> bool {
	scanner.at += 1
	scan_whitespace(scanner)

	if scan_expect(scanner, '}') {
		return true
	}

	for {
		start := scanner.at
		scan_string(scanner) or_return
		if scanner.at == start + 2 {
			return false
		}

		scan_whitespace(scanner)
		scan_expect(scanner, ':') or_return
		scan_whitespace(scanner)
		scan_value(scanner) or_return
		scan_whitespace(scanner)

		if scan_expect(scanner, ',') {
			scan_whitespace(scanner)
			continue
		}

		return scan_expect(scanner, '}')
	}
}

@(private = "file")
scan_array :: proc(scanner: ^Json_Scanner) -> bool {
	scanner.at += 1
	scan_whitespace(scanner)

	if scan_expect(scanner, ']') {
		return true
	}

	for {
		scan_whitespace(scanner)
		scan_value(scanner) or_return
		scan_whitespace(scanner)

		if scan_expect(scanner, ',') {
			continue
		}

		return scan_expect(scanner, ']')
	}
}

@(private = "file")
scan_string :: proc(scanner: ^Json_Scanner) -> bool {
	scan_expect(scanner, '"') or_return

	for scanner.at < len(scanner.text) {
		character := scanner.text[scanner.at]

		switch {
		case character == '"':
			scanner.at += 1
			return true

		case character == '\\':
			scanner.at += 1
			scan_escape(scanner) or_return

		case character < 0x20:
			return false

		case character < utf8.RUNE_SELF:
			scanner.at += 1

		case:
			r, width := utf8.decode_rune_in_string(scanner.text[scanner.at:])
			if r == utf8.RUNE_ERROR && width == 1 {
				return false
			}
			scanner.at += width
		}
	}

	return false
}

@(private = "file")
scan_escape :: proc(scanner: ^Json_Scanner) -> bool {
	if scanner.at >= len(scanner.text) {
		return false
	}

	escape := scanner.text[scanner.at]
	scanner.at += 1

	switch escape {
	case '"', '\\', '/', 'b', 'f', 'n', 'r', 't':
		return true

	case 'u':
		return scan_unicode_escape(scanner)
	}

	return false
}

@(private = "file")
scan_unicode_escape :: proc(scanner: ^Json_Scanner) -> bool {
	unit := scan_hex4(scanner) or_return

	if utf8.SURROGATE_LOW_MIN <= unit && unit <= utf8.SURROGATE_MAX {
		return false
	}

	if utf8.SURROGATE_MIN <= unit && unit <= utf8.SURROGATE_HIGH_MAX {
		if !scan_literal(scanner, `\u`) {
			return false
		}

		low := scan_hex4(scanner) or_return
		return utf8.SURROGATE_LOW_MIN <= low && low <= utf8.SURROGATE_MAX
	}

	return true
}

@(private = "file")
scan_hex4 :: proc(scanner: ^Json_Scanner) -> (unit: rune, ok: bool) {
	if scanner.at + 4 > len(scanner.text) {
		return 0, false
	}

	for digit in transmute([]byte)scanner.text[scanner.at:scanner.at + 4] {
		value: rune

		switch digit {
		case '0' ..= '9':
			value = rune(digit - '0')

		case 'a' ..= 'f':
			value = rune(digit - 'a' + 10)

		case 'A' ..= 'F':
			value = rune(digit - 'A' + 10)

		case:
			return 0, false
		}

		unit = unit * 16 + value
	}

	scanner.at += 4

	return unit, true
}

@(private = "file")
scan_number :: proc(scanner: ^Json_Scanner) -> bool {
	start := scanner.at

	scan_byte_in(scanner, "-")

	if !scan_byte_in(scanner, "0") {
		scan_digits(scanner) or_return
	}

	if scan_byte_in(scanner, ".") {
		scan_digits(scanner) or_return
	}

	if scan_byte_in(scanner, "eE") {
		scan_byte_in(scanner, "+-")
		scan_digits(scanner) or_return
	}

	value, parsed := strconv.parse_f64(scanner.text[start:scanner.at])

	return parsed && !math.is_inf(value) && !math.is_nan(value)
}

@(private = "file")
scan_byte_in :: proc(scanner: ^Json_Scanner, choices: string) -> bool {
	if scanner.at < len(scanner.text) && strings.index_byte(choices, scanner.text[scanner.at]) >= 0 {
		scanner.at += 1
		return true
	}

	return false
}

@(private = "file")
scan_digits :: proc(scanner: ^Json_Scanner) -> bool {
	found := false

	for scan_byte_in(scanner, "0123456789") {
		found = true
	}

	return found
}
