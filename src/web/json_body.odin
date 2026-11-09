package web

import "core:encoding/json"

import http "deps:odin-http"

JSON_BODY_LIMIT :: 64 * 1024

Json_Object_Handler :: #type proc(user_data: rawptr, response: ^http.Response, fields: json.Object)

@(private = "file")
Json_Body_Read :: struct {
	user_data: rawptr,
	response:  ^http.Response,
	on_object: Json_Object_Handler,
}

read_json_object :: proc(request: ^http.Request, response: ^http.Response, max_length: int, user_data: rawptr, on_object: Json_Object_Handler) {
	body_read := new_clone(Json_Body_Read{user_data, response, on_object}, context.temp_allocator)

	http.body(request, max_length, body_read, on_json_body)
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

@(private = "file")
on_json_body :: proc(user_data: rawptr, body: http.Body, err: http.Body_Error) {
	body_read := (^Json_Body_Read)(user_data)
	response := body_read.response

	if err != nil {
		if http.body_error_status(err) == .Payload_Too_Large {
			respond_error(response, "payload_too_large", .Payload_Too_Large)
		} else {
			respond_error(response, "invalid_payload", .Bad_Request)
		}

		return
	}

	fields, ok := parse_json_object(body)
	if !ok {
		respond_error(response, "invalid_payload", .Bad_Request)
		return
	}

	body_read.on_object(body_read.user_data, response, fields)
}
