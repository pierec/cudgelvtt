package web

MAX_REQUEST_CONTENT_LENGTH :: 1 << 30

request_framing_is_valid :: proc(transfer_encoding, content_length: Maybe(string)) -> bool {
	if transfer_encoding != nil {
		return false
	}

	length, has_length := content_length.?

	return !has_length || content_length_is_valid(length)
}

@(private = "file")
content_length_is_valid :: proc(text: string) -> bool {
	if text == "" {
		return false
	}

	value := 0

	for index in 0 ..< len(text) {
		digit := text[index]

		if digit < '0' || digit > '9' {
			return false
		}

		value = value * 10 + int(digit - '0')

		if value > MAX_REQUEST_CONTENT_LENGTH {
			return false
		}
	}

	return true
}
