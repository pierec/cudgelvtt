package httpd

MAX_CHUNK_LINE_BYTES :: 1024

Chunk_Status :: enum {
	need_more,
	done,
	malformed,
	too_large,
}

@(private)
Chunk_State :: enum {
	size,
	extension,
	size_end,
	data,
	data_cr,
	data_lf,
	trailer,
	trailer_end,
}

// Decodes a chunked body a few bytes at a time, so the caller never holds more than it has received.
// The zero value is ready to use.
@(private)
Chunk_Decoder :: struct {
	state:         Chunk_State,
	size:          int,
	has_digits:    bool,
	remaining:     int,
	line_length:   int,
	trailer_bytes: int,
}

// Appends decoded data to `body` and reports how much of `input` it used. After `.done`, the
// unused bytes belong to the next request.
@(private)
decode_chunks :: proc(decoder: ^Chunk_Decoder, input: []byte, limit: int, body: ^[dynamic]byte) -> (consumed: int, status: Chunk_Status) {
	for consumed < len(input) {
		if decoder.state == .data {
			count := min(decoder.remaining, len(input) - consumed)
			append(body, ..input[consumed:][:count])
			consumed += count
			decoder.remaining -= count

			if decoder.remaining == 0 {
				decoder.state = .data_cr
			}

			continue
		}

		status = decode_byte(decoder, input[consumed], limit, len(body^))
		consumed += 1

		if status != .need_more {
			return consumed, status
		}
	}

	return consumed, .need_more
}

@(private = "file")
decode_byte :: proc(decoder: ^Chunk_Decoder, character: byte, limit: int, decoded: int) -> Chunk_Status {
	switch decoder.state {
	case .size, .extension:
		decoder.line_length += 1
		if decoder.line_length > MAX_CHUNK_LINE_BYTES {
			return .malformed
		}

		return decode_size_line_byte(decoder, character, limit, decoded)

	case .size_end:
		if character != '\n' {
			return .malformed
		}

		if decoder.size == 0 {
			decoder.state, decoder.line_length = .trailer, 0
		} else {
			decoder.state, decoder.remaining = .data, decoder.size
		}

	case .data:

	case .data_cr:
		if character != '\r' {
			return .malformed
		}

		decoder.state = .data_lf

	case .data_lf:
		if character != '\n' {
			return .malformed
		}

		decoder^ = Chunk_Decoder{}

	case .trailer:
		decoder.trailer_bytes += 1
		if decoder.trailer_bytes > MAX_HEAD_BYTES || character == '\n' {
			return .malformed
		}

		if character == '\r' {
			decoder.state = .trailer_end
		} else {
			decoder.line_length += 1
		}

	case .trailer_end:
		decoder.trailer_bytes += 1
		if character != '\n' {
			return .malformed
		}

		if decoder.line_length == 0 {
			return .done
		}

		decoder.state, decoder.line_length = .trailer, 0
	}

	return .need_more
}

@(private = "file")
decode_size_line_byte :: proc(decoder: ^Chunk_Decoder, character: byte, limit: int, decoded: int) -> Chunk_Status {
	if decoder.state == .extension {
		switch character {
		case '\r':
			decoder.state = .size_end

		case '\n':
			return .malformed
		}

		return .need_more
	}

	if digit, is_hex := hex_value(character); is_hex {
		if decoder.size > (limit - decoded) / 16 {
			return .too_large
		}

		decoder.size = decoder.size * 16 + digit
		decoder.has_digits = true

		return decoded + decoder.size > limit ? .too_large : .need_more
	}

	if !decoder.has_digits || (character != ';' && character != '\r') {
		return .malformed
	}

	decoder.state = character == ';' ? .extension : .size_end

	return .need_more
}

@(private = "file")
hex_value :: proc(character: byte) -> (value: int, ok: bool) {
	switch character {
	case '0' ..= '9':
		return int(character - '0'), true

	case 'a' ..= 'f':
		return int(character - 'a') + 10, true

	case 'A' ..= 'F':
		return int(character - 'A') + 10, true
	}

	return 0, false
}
