package web

import "core:encoding/json"

import "../httpd"

JSON_BODY_LIMIT :: 64 * 1024

// Answers the request itself when the body is too large or is not a JSON object.
read_json_object :: proc(request: ^httpd.Request, response: ^httpd.Response, max_length: int) -> (fields: json.Object, ok: bool) {
	body, err := httpd.read_body(request, max_length)

	switch err {
	case .none:
		fields, ok = parse_json_object(string(body))

	case .too_large:
		respond_error(response, "payload_too_large", .Payload_Too_Large)
		return nil, false

	case .incomplete, .malformed:
	}

	if !ok {
		respond_error(response, "invalid_payload", .Bad_Request)
	}

	return fields, ok
}

parse_json_object :: proc(body: string) -> (fields: json.Object, ok: bool) {
	if !json_within_depth(body) || !json_is_strict(body) {
		return nil, false
	}

	context.allocator = context.temp_allocator

	parser := json.make_parser_from_string(body, JSON_BODY_SPECIFICATION, allocator = context.temp_allocator)

	value, err := json.parse_value(&parser)
	if err != nil || parser.curr_token.kind != .EOF {
		return nil, false
	}

	return value.(json.Object)
}
