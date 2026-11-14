// Writes every f64 the JSON marshaller meets as the shortest decimal text that parses back to the
// same f64, laid out as JavaScript's Number toString does ([OBJ-2]). Importing this package installs
// the marshaller for the whole process, so `web` and `store` write numbers the same way.
package json_number

import "base:runtime"
import "core:encoding/json"
import "core:io"
import "core:math"
import "core:strconv"
import "core:strings"

// JavaScript switches to exponent notation outside these decimal exponents.
@(private = "file")
LARGEST_PLAIN_EXPONENT :: 21

@(private = "file")
SMALLEST_PLAIN_EXPONENT :: -6

@(private = "file")
marshallers: map[typeid]json.User_Marshaler

@(init, private = "file")
install :: proc "contextless" () {
	context = runtime.default_context()

	if json._user_marshalers == nil {
		json.set_user_marshalers(&marshallers)
	}

	error := json.register_user_marshaler(f64, marshal_f64)
	assert(error == .None, "another f64 JSON marshaller is installed")
}

@(private = "file")
marshal_f64 :: proc(w: io.Writer, v: any, opt: ^json.Marshal_Options) -> json.Marshal_Error {
	buffer: [32]byte
	_, error := io.write_string(w, format(buffer[:], (^f64)(v.data)^))
	return error
}

// Non-finite values have no JSON number, so they become `null` as JSON.stringify writes them. Negative
// zero becomes `0`, as JSON.stringify writes it and as the server reads `-0` back.
format :: proc(buffer: []byte, value: f64) -> string {
	if math.is_nan(value) || math.is_inf(value) {
		return "null"
	}

	if value == 0 {
		return "0"
	}

	scientific: [32]byte
	negative, digits, exponent := shortest_digits(scientific[:], value)

	builder := strings.builder_from_bytes(buffer)
	if negative {
		strings.write_byte(&builder, '-')
	}

	point := exponent + 1
	count := len(digits)

	switch {
	case count <= point && point <= LARGEST_PLAIN_EXPONENT:
		strings.write_string(&builder, digits)
		write_zeros(&builder, point - count)

	case 0 < point && point <= LARGEST_PLAIN_EXPONENT:
		strings.write_string(&builder, digits[:point])
		strings.write_byte(&builder, '.')
		strings.write_string(&builder, digits[point:])

	case SMALLEST_PLAIN_EXPONENT < point && point <= 0:
		strings.write_string(&builder, "0.")
		write_zeros(&builder, -point)
		strings.write_string(&builder, digits)

	case:
		strings.write_byte(&builder, digits[0])
		if count > 1 {
			strings.write_byte(&builder, '.')
			strings.write_string(&builder, digits[1:])
		}
		strings.write_string(&builder, "e+" if exponent > 0 else "e-")
		strings.write_int(&builder, abs(exponent))
	}

	return strings.to_string(builder)
}

// strconv's shortest scientific form, `±d.ddde±xx`, split into its sign, its significant digits
// with the point removed, and its decimal exponent. The digits are written into `scratch`.
@(private = "file")
shortest_digits :: proc(scratch: []byte, value: f64) -> (negative: bool, digits: string, exponent: int) {
	text: [32]byte
	scientific := strconv.write_float(text[:], value, 'e', -1, 64)

	negative = scientific[0] == '-'
	mantissa, _, exponent_text := strings.partition(scientific[1:], "e")

	count := 0
	for character in transmute([]byte)mantissa {
		if character != '.' {
			scratch[count] = character
			count += 1
		}
	}

	exponent, _ = strconv.parse_int(exponent_text, 10)
	return negative, string(scratch[:count]), exponent
}

@(private = "file")
write_zeros :: proc(builder: ^strings.Builder, count: int) {
	for _ in 0 ..< count {
		strings.write_byte(builder, '0')
	}
}
