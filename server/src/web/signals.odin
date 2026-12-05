package web

import "core:encoding/json"

import "../core"
import "../httpd"

BECKON_TARGET_FIELDS :: []string{"x", "y", "w", "h"}

Signal_Reply :: struct {}

Beckon_Target_Wire :: struct {
	id: string `json:",omitempty"`,
	x:  f64,
	y:  f64,
	w:  f64,
	h:  f64,
}

Beckon_Event_Body :: struct {
	client_id: string,
	name:      string,
	target:    Beckon_Target_Wire,
}

handle_signals :: proc(state: ^Web_State, stored: core.Stored_Chamber, client: core.Client, request: ^httpd.Request, response: ^httpd.Response) {
	fields, read := read_json_object(request, response, JSON_BODY_LIMIT)
	if !read {
		return
	}

	incoming, parsed := parse_signal(fields)
	if !parsed {
		respond_error(response, "invalid_payload", .Bad_Request)
		return
	}

	chamber, loaded := core.hold_chamber(state.chambers, stored.id)
	if !loaded {
		respond_failure(response)
		return
	}

	rejection := core.signal(state.chambers, chamber, client, incoming)
	core.release_chamber(state.chambers, chamber)

	switch rejection {
	case .none:
		respond_json(response, Signal_Reply{})

	case .invalid_payload:
		respond_error(response, "invalid_payload", .Bad_Request)

	case .not_connected:
		respond_error(response, "not_connected", .Conflict)
	}
}

// Maps the envelope ([API-11]): `type` names the kind, and the other keys are exactly that kind's.
parse_signal :: proc(fields: json.Object) -> (incoming: core.Signal, ok: bool) {
	type, is_string := fields["type"].(json.String)
	if !is_string {
		return {}, false
	}

	switch type {
	case "beckon":
		target_fields, is_object := fields["target"].(json.Object)
		if !is_object || len(fields) != 2 {
			return {}, false
		}

		target := parse_beckon_target(target_fields) or_return

		return core.Beckon{target}, true
	}

	return {}, false
}

// Maps the body's shape onto a target; the core decides which values a target may hold ([BECKON-5]).
parse_beckon_target :: proc(fields: json.Object) -> (target: core.Beckon_Target, ok: bool) {
	expected := len(BECKON_TARGET_FIELDS)

	if "id" in fields {
		id, is_string := fields["id"].(json.String)
		if !is_string {
			return {}, false
		}

		target.id = id
		expected += 1
	}

	if len(fields) != expected {
		return {}, false
	}

	ok = true
	target.x = beckon_number(fields, "x", &ok)
	target.y = beckon_number(fields, "y", &ok)
	target.w = beckon_number(fields, "w", &ok)
	target.h = beckon_number(fields, "h", &ok)

	return target, ok
}

beckon_event_body :: proc(sent: core.Beckon_Sent) -> Beckon_Event_Body {
	target := sent.target

	return Beckon_Event_Body{sent.client_id, sent.name, Beckon_Target_Wire{target.id.? or_else "", target.x, target.y, target.w, target.h}}
}

@(private = "file")
beckon_number :: proc(fields: json.Object, name: string, ok: ^bool) -> f64 {
	#partial switch typed in fields[name] {
	case json.Integer:
		return f64(typed)

	case json.Float:
		return typed
	}

	ok^ = false

	return 0
}
