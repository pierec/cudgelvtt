// Writes every string the JSON marshaller meets with the same bytes as the stock marshaller, but
// hands each run of plain characters to the writer whole instead of one rune at a time. A snapshot
// is mostly note text, and the stock path made a large one take seconds. Importing this package
// installs the marshaller for the whole process.
package json_text

import "base:runtime"
import "core:encoding/json"
import "core:io"
import "core:unicode/utf8"

@(private = "file")
HEX_DIGITS :: "0123456789abcdef"

@(private = "file")
marshallers: map[typeid]json.User_Marshaler

@(init, private = "file")
install :: proc "contextless" () {
	context = runtime.default_context()

	if json._user_marshalers == nil {
		json.set_user_marshalers(&marshallers)
	}

	error := json.register_user_marshaler(string, marshal_string)
	assert(error == .None, "another string JSON marshaller is installed")
}

@(private = "file")
marshal_string :: proc(w: io.Writer, v: any, opt: ^json.Marshal_Options) -> json.Marshal_Error {
	return write_quoted(w, (^string)(v.data)^)
}

write_quoted :: proc(w: io.Writer, text: string) -> io.Error {
	io.write_byte(w, '"') or_return

	for rest := text; len(rest) > 0; {
		if plain := plain_prefix(rest); plain > 0 {
			io.write_string(w, rest[:plain]) or_return
			rest = rest[plain:]
			continue
		}

		character, width := rune(rest[0]), 1
		if character >= utf8.RUNE_SELF {
			character, width = utf8.decode_rune_in_string(rest)
		}

		if width == 1 && character == utf8.RUNE_ERROR {
			hex := HEX_DIGITS
			io.write_string(w, `\x`) or_return
			io.write_byte(w, hex[rest[0] >> 4]) or_return
			io.write_byte(w, hex[rest[0] & 0xf]) or_return
		} else {
			io.write_escaped_rune(w, character, '"', false, nil, true) or_return
		}

		rest = rest[width:]
	}

	return io.write_byte(w, '"')
}

// How many leading bytes are printable ASCII that JSON writes as themselves.
@(private = "file")
plain_prefix :: proc(text: string) -> int {
	for index in 0 ..< len(text) {
		switch text[index] {
		case 0x20 ..= 0x7e:
			if text[index] == '"' || text[index] == '\\' {
				return index
			}

		case:
			return index
		}
	}

	return len(text)
}
