package web

import "core:encoding/json"
import "core:strings"

import "../httpd"

JSON_BODY_LIMIT :: 64 * 1024

// Answers the request itself when it is not declared as JSON ([API-15]), which is judged before the
// body is read ([API-15d]), or when the body is too large or is not a JSON object.
read_json_object :: proc(request: ^httpd.Request, response: ^httpd.Response, max_length: int) -> (fields: json.Object, ok: bool) {
	if !declares_json(request.headers["content-type"]) {
		respond_error(response, "unsupported_media_type", .Unsupported_Media_Type)
		return nil, false
	}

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

// Whether a `Content-Type` names `application/json`, in any case and with any parameters ([API-15b]).
declares_json :: proc(content_type: string) -> bool {
	media_type := content_type
	if parameters := strings.index_byte(content_type, ';'); parameters >= 0 {
		media_type = content_type[:parameters]
	}

	return equal_ascii_fold(strings.trim(media_type, " \t"), "application/json")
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
