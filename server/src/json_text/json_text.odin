// Writes every string the JSON marshaller meets as its UTF-8 bytes, escaping only `"`, `\`, the
// C0 and C1 controls with DEL, and the line and paragraph separators (ADR 0071). A byte that is
// not UTF-8 becomes U+FFFD. Runs of characters written as themselves go to the writer whole
// instead of one rune at a time: a snapshot is mostly note text, and the stock path made a large
// one take seconds. Importing this package installs the marshaller for the whole process.
package json_text

import "base:runtime"
import "core:encoding/json"
import "core:io"
import "core:unicode/utf8"

@(private = "file")
HEX_DIGITS :: "0123456789abcdef"

@(private = "file")
REPLACEMENT_CHARACTER :: "\xef\xbf\xbd"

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

		character, width := utf8.decode_rune_in_string(rest)
		if is_bad_byte(character, width) {
			io.write_string(w, REPLACEMENT_CHARACTER) or_return
		} else {
			write_escaped(w, character) or_return
		}

		rest = rest[width:]
	}

	return io.write_byte(w, '"')
}

// How many leading bytes are well-formed UTF-8 of characters JSON text writes as themselves.
@(private = "file")
plain_prefix :: proc(text: string) -> int {
	index := 0
	for index < len(text) {
		if text[index] < utf8.RUNE_SELF {
			if needs_escape(rune(text[index])) {
				return index
			}

			index += 1
			continue
		}

		character, width := utf8.decode_rune_in_string(text[index:])
		if is_bad_byte(character, width) || needs_escape(character) {
			return index
		}

		index += width
	}

	return len(text)
}

@(private = "file")
is_bad_byte :: proc(character: rune, width: int) -> bool {
	return character == utf8.RUNE_ERROR && width == 1
}

@(private = "file")
needs_escape :: proc(character: rune) -> bool {
	switch character {
	case 0x00 ..= 0x1f, '"', '\\', 0x7f ..= 0x9f, 0x2028, 0x2029:
		return true
	}

	return false
}

@(private = "file")
short_escape :: proc(character: rune) -> (escape: string, ok: bool) {
	switch character {
	case '"':
		return `\"`, true
	case '\\':
		return `\\`, true
	case '\b':
		return `\b`, true
	case '\t':
		return `\t`, true
	case '\n':
		return `\n`, true
	case '\f':
		return `\f`, true
	case '\r':
		return `\r`, true
	}

	return "", false
}

@(private = "file")
write_escaped :: proc(w: io.Writer, character: rune) -> io.Error {
	if short, has_short := short_escape(character); has_short {
		_, err := io.write_string(w, short)
		return err
	}

	hex := HEX_DIGITS
	io.write_string(w, `\u`) or_return
	for nibble in 0 ..< 4 {
		shift := uint(12 - 4 * nibble)
		io.write_byte(w, hex[(character >> shift) & 0xf]) or_return
	}

	return nil
}
