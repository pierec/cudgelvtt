package web

import "core:encoding/json"

import http "deps:odin-http"

import "../core"

META_OP_FIELD_COUNT :: 3
META_PATCH_FIELD_COUNT :: 1

Op_Request :: struct {
	state:   ^Web_State,
	chamber: ^core.Chamber,
	client:  core.Client,
}

Op_Reply :: struct {
	seq: i64,
}

handle_ops :: proc(state: ^Web_State, stored: core.Stored_Chamber, client: core.Client, request: ^http.Request, response: ^http.Response) {
	chamber := core.ensure_chamber_loaded(state.chambers, stored)
	op_request := new_clone(Op_Request{state, chamber, client}, context.temp_allocator)

	read_json_object(request, response, state.chambers.quotas.op_payload_bytes, op_request, on_op_object)
}

@(private = "file")
on_op_object :: proc(user_data: rawptr, response: ^http.Response, fields: json.Object) {
	op_request := (^Op_Request)(user_data)

	op, parsed := parse_meta_op(fields)
	if !parsed {
		respond_error(response, "invalid_payload", .Bad_Request)
		return
	}

	seq, rejection := core.submit_op(op_request.state.chambers, op_request.chamber, op_request.client, op)

	switch rejection {
	case .none:
		http.respond_json(response, Op_Reply{seq})

	case .invalid_name:
		respond_error(response, "invalid_name", .Unprocessable_Content)
	}
}

@(private = "file")
parse_meta_op :: proc(fields: json.Object) -> (op: core.Op, ok: bool) {
	if len(fields) != META_OP_FIELD_COUNT {
		return {}, false
	}

	op_id := fields["op_id"].(json.String) or_return
	type := fields["type"].(json.String) or_return
	patch := fields["patch"].(json.Object) or_return

	if op_id == "" || type != "meta" || len(patch) != META_PATCH_FIELD_COUNT {
		return {}, false
	}

	name := patch["name"].(json.String) or_return

	return core.Op{op_id, .meta, core.Meta_Patch{name}}, true
}
