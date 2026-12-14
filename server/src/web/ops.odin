package web

import "core:encoding/json"
import "core:math"
import "core:reflect"
import "core:time"

import "../core"
import "../httpd"

OBJECT_FIELDS :: []string{"id", "kind", "parent", "x", "y", "w", "h", "rot", "z", "props"}
OUTLINE_PROPS :: []string{"shape", "label", "color"}
OPTIONAL_OUTLINE_PROPS :: []string{"points", "label_at"}
OPTIONAL_POI_PROPS :: []string{"points", "label_at", "icon"}

Op_Reply :: struct {
	seq: Maybe(i64),
}

Op_Parse_Failure :: enum {
	none,
	invalid_payload,
	unknown_kind,
}

handle_ops :: proc(state: ^Web_State, stored: core.Stored_Chamber, client: core.Client, request: ^httpd.Request, response: ^httpd.Response) {
	fields, read := read_json_object(request, response, state.chambers.quotas.op_payload_bytes)
	if !read {
		return
	}

	op, failure := parse_op(fields)
	age, age_ok := parse_op_age(fields)
	if !age_ok {
		failure = .invalid_payload
	}

	if failure != .none {
		code, _ := reflect.enum_name_from_value(failure)
		respond_error(response, code, .Bad_Request if failure == .invalid_payload else .Unprocessable_Content)
		return
	}

	chamber, loaded := core.hold_chamber(state.chambers, stored.id)
	if !loaded {
		respond_failure(response)
		return
	}

	// A retry answers the seq it took before without applying again, so only a new seq counts.
	seq_before := chamber.seq
	seq, rejection := core.submit_op(state.chambers, chamber, client, op, age)
	applied := chamber.seq != seq_before
	core.release_chamber(state.chambers, chamber)

	if applied {
		count_applied_op()
	}

	switch rejection {
	case .none:
		respond_json(response, Op_Reply{seq})

	case .invalid_payload:
		respond_error(response, "invalid_payload", .Bad_Request)

	case .duplicate_id, .stale_op, .revert_superseded, .revert_expired:
		code, _ := reflect.enum_name_from_value(rejection)
		respond_error(response, code, .Conflict)

	case .storage_failed:
		respond_failure(response)

	case .invalid_name, .immutable_field, .kind_mismatch, .invalid_size, .parent_not_container, .invalid_attachment, .invalid_line, .invalid_polygon, .invalid_parent, .rotation_not_allowed, .parent_without_coordinates, .unknown_image, .object_quota_exceeded, .state_quota_exceeded, .event_too_large:
		code, _ := reflect.enum_name_from_value(rejection)
		respond_error(response, code, .Unprocessable_Content)
	}
}

// Parsed strings and slices live in the request's temp allocator; the core copies what it keeps.
// Every op type may carry `age_ms`, which parse_op_age reads.
parse_op :: proc(fields: json.Object) -> (op: core.Op, failure: Op_Parse_Failure) {
	op_id, has_op_id := fields["op_id"].(json.String)
	if !has_op_id || !core.valid_op_id(op_id) {
		return {}, .invalid_payload
	}

	op, failure = parse_op_fields(fields, .submitted)
	op.op_id = op_id

	return op, failure
}

// A submitted op carries `op_id` and may carry `age_ms`; an op within a batch carries neither ([OPS-12e]).
@(private = "file")
Op_Envelope :: enum {
	submitted,
	batched,
}

@(private = "file")
parse_op_fields :: proc(fields: json.Object, envelope: Op_Envelope) -> (op: core.Op, failure: Op_Parse_Failure) {
	type_name, has_type := fields["type"].(json.String)
	if !has_type {
		return {}, .invalid_payload
	}

	type, known_type := reflect.enum_from_name(core.Op_Type, type_name)
	if !known_type || (envelope == .batched && type not_in core.BATCHED_OP_TYPES) {
		return {}, .invalid_payload
	}

	op = core.Op{type = type}

	switch type {
	case .add:
		object_fields, has_object := fields["object"].(json.Object)
		if !has_op_fields(fields, envelope, "object") || !has_object {
			return {}, .invalid_payload
		}

		object, assign_z, object_failure := parse_object(object_fields)
		op.object, op.assign_z = object, assign_z
		return op, object_failure

	case .update:
		id, has_id := fields["id"].(json.String)
		kind_name, has_kind := fields["kind"].(json.String)
		patch_fields, has_patch := fields["patch"].(json.Object)
		if !has_op_fields(fields, envelope, "id", "kind", "patch") || !has_id || !has_kind || !has_patch {
			return {}, .invalid_payload
		}

		kind, known_kind := reflect.enum_from_name(core.Object_Kind, kind_name)
		if !known_kind {
			return {}, .unknown_kind
		}

		patch, patch_ok := parse_object_patch(patch_fields, kind)
		op.id, op.kind, op.patch = id, kind, patch
		return op, .none if patch_ok else .invalid_payload

	case .delete:
		id, has_id := fields["id"].(json.String)
		if !has_op_fields(fields, envelope, "id") || !has_id {
			return {}, .invalid_payload
		}

		op.id = id
		return op, .none

	case .meta:
		patch_fields, has_patch := fields["patch"].(json.Object)
		if !has_op_fields(fields, envelope, "patch") || !has_patch || len(patch_fields) == 0 || !has_only(patch_fields, {"name", "skull", "square_scale", "hex_scale"}) {
			return {}, .invalid_payload
		}

		ok := true
		name: Maybe(string)
		if "name" in patch_fields {
			name = required_string(patch_fields, "name", &ok)
		}

		skull: Maybe(bool)
		if "skull" in patch_fields {
			skull = required_bool(patch_fields, "skull", &ok)
		}

		op.meta = core.Meta_Patch {
			name         = name,
			skull        = skull,
			square_scale = listed_scale(patch_fields, "square_scale", &ok),
			hex_scale    = listed_scale(patch_fields, "hex_scale", &ok),
		}
		return op, .none if ok else .invalid_payload

	case .batch:
		entries, has_ops := fields["ops"].(json.Array)
		if !has_op_fields(fields, envelope, "ops") || !has_ops || len(entries) == 0 {
			return {}, .invalid_payload
		}

		op.ops, failure = parse_batched_ops(entries)
		return op, failure

	case .revert:
		if !has_op_fields(fields, envelope, "seq") {
			return {}, .invalid_payload
		}

		ok := true
		op.reverted_seq = i64(required_integer(fields, "seq", &ok))
		return op, .none if ok else .invalid_payload
	}

	return {}, .invalid_payload
}

@(private = "file")
parse_batched_ops :: proc(entries: json.Array) -> (ops: []core.Op, failure: Op_Parse_Failure) {
	ops = make([]core.Op, len(entries), context.temp_allocator)

	for entry, index in entries {
		fields, is_object := entry.(json.Object)
		if !is_object {
			return nil, .invalid_payload
		}

		ops[index], failure = parse_op_fields(fields, .batched)
		if failure != .none {
			return nil, failure
		}
	}

	return ops, .none
}

// `age_ms` is a non-negative integer of milliseconds, absent meaning 0 ([OPS-8c]). Any age past
// core.MAX_OP_AGE is equally stale, so larger values are capped where they would overflow.
parse_op_age :: proc(fields: json.Object) -> (age: time.Duration, ok: bool) {
	if "age_ms" not_in fields {
		return 0, true
	}

	milliseconds: f64
	#partial switch typed in fields["age_ms"] {
	case json.Integer:
		milliseconds = f64(typed)

	case json.Float:
		milliseconds = typed

	case:
		return 0, false
	}

	if milliseconds < 0 || milliseconds != math.trunc(milliseconds) {
		return 0, false
	}

	capped := min(milliseconds, f64(core.MAX_OP_AGE / time.Millisecond) + 1)

	return time.Duration(capped) * time.Millisecond, true
}

// A missing `parent`, `rot`, or `z` takes its default ([OBJ-1c]); `assign_z` reports the missing `z`.
@(private = "file")
parse_object :: proc(fields: json.Object) -> (object: core.Object, assign_z: bool, failure: Op_Parse_Failure) {
	if !has_only(fields, OBJECT_FIELDS) {
		return {}, false, .invalid_payload
	}

	id, has_id := fields["id"].(json.String)
	kind_name, has_kind := fields["kind"].(json.String)
	props_fields, has_props := fields["props"].(json.Object)
	if !has_id || id == "" || !has_kind || !has_props {
		return {}, false, .invalid_payload
	}

	object.id = id
	ok := true

	object.parent = optional_string(fields, "parent", &ok)
	object.x = required_number(fields, "x", &ok)
	object.y = required_number(fields, "y", &ok)
	object.w = required_number(fields, "w", &ok)
	object.h = required_number(fields, "h", &ok)
	object.rot = optional_number(fields, "rot", &ok).? or_else 0

	z := optional_z(fields, &ok)
	object.z, assign_z = z.? or_else 0, z == nil

	if !ok {
		return {}, false, .invalid_payload
	}

	kind, known_kind := reflect.enum_from_name(core.Object_Kind, kind_name)
	if !known_kind {
		return {}, false, .unknown_kind
	}

	props, props_ok := parse_props(props_fields, kind)
	if !props_ok {
		return {}, false, .invalid_payload
	}

	object.kind, object.props = kind, props

	return object, assign_z, .none
}

@(private = "file")
parse_object_patch :: proc(fields: json.Object, kind: core.Object_Kind) -> (patch: core.Object_Patch, ok: bool) {
	if !has_only(fields, OBJECT_FIELDS) {
		return {}, false
	}

	ok = true

	if "id" in fields {
		_, ok = fields["id"].(json.String)
		patch.named_immutable += {.id}
	}

	if "kind" in fields {
		_, is_string := fields["kind"].(json.String)
		ok &&= is_string
		patch.named_immutable += {.kind}
	}

	if "parent" in fields {
		patch.parent = optional_string(fields, "parent", &ok)
	}

	patch.x = optional_number(fields, "x", &ok)
	patch.y = optional_number(fields, "y", &ok)
	patch.w = optional_number(fields, "w", &ok)
	patch.h = optional_number(fields, "h", &ok)
	patch.rot = optional_number(fields, "rot", &ok)
	patch.z = optional_z(fields, &ok)

	if "props" in fields {
		props_fields, is_object := fields["props"].(json.Object)
		props, props_ok := parse_props(props_fields, kind)
		patch.props = props
		ok &&= is_object && props_ok
	}

	return patch, ok
}

// Props are read as the props of `kind`, named by the object an `add` carries or by an `update`
// ([OPS-3c]); a POI's props are named like a room's plus an optional `icon`, and each kind has its own shapes.
@(private = "file")
parse_props :: proc(fields: json.Object, kind: core.Object_Kind) -> (props: core.Props, ok: bool) {
	ok = true

	switch kind {
	case .note:
		ok = has_names(fields, {"text", "color", "size", "wrap"})
		props = core.Note_Props {
			text  = required_string(fields, "text", &ok),
			color = required_string(fields, "color", &ok),
			size  = required_integer(fields, "size", &ok),
			wrap  = required_bool(fields, "wrap", &ok),
		}

	case .hex:
		ok = has_names(fields, {"orientation", "label", "color"}, {"label_at"})
		props = core.Hex_Props {
			orientation = required_enum(core.Hex_Orientation, fields, "orientation", &ok),
			label       = required_string(fields, "label", &ok),
			color       = required_string(fields, "color", &ok),
			label_at    = parse_label_offset(fields, &ok),
		}

	case .room:
		ok = has_names(fields, OUTLINE_PROPS, OPTIONAL_OUTLINE_PROPS)
		props = core.Room_Props {
			shape    = required_enum(core.Room_Shape, fields, "shape", &ok),
			label    = required_string(fields, "label", &ok),
			color    = required_string(fields, "color", &ok),
			points   = parse_vertices(fields, &ok),
			label_at = parse_label_offset(fields, &ok),
		}

	case .poi:
		ok = has_names(fields, OUTLINE_PROPS, OPTIONAL_POI_PROPS)
		props = core.Poi_Props {
			shape    = required_enum(core.Poi_Shape, fields, "shape", &ok),
			label    = required_string(fields, "label", &ok),
			color    = required_string(fields, "color", &ok),
			points   = parse_vertices(fields, &ok),
			label_at = parse_label_offset(fields, &ok),
			icon     = optional_enum(core.Poi_Icon, fields, "icon", &ok),
		}

	case .image:
		ok = has_names(fields, {"file", "natural_w", "natural_h", "label"}, {"label_at"})
		props = core.Image_Props {
			file      = required_string(fields, "file", &ok),
			natural_w = required_integer(fields, "natural_w", &ok),
			natural_h = required_integer(fields, "natural_h", &ok),
			label     = required_string(fields, "label", &ok),
			label_at  = parse_label_offset(fields, &ok),
		}

	case .frame:
		ok = has_names(fields, {"weight", "dash", "color", "label"}, {"label_at", "square_scale", "hex_scale"})
		props = core.Frame_Props {
			weight       = required_enum(core.Line_Weight, fields, "weight", &ok),
			dash         = required_enum(core.Line_Dash, fields, "dash", &ok),
			color        = required_string(fields, "color", &ok),
			label        = required_string(fields, "label", &ok),
			label_at     = parse_label_offset(fields, &ok),
			square_scale = optional_scale(fields, "square_scale", &ok),
			hex_scale    = optional_scale(fields, "hex_scale", &ok),
		}

	case .line:
		ok = has_names(fields, {"weight", "dash", "color", "label", "points"}, {"bends", "label_at", "decorations"})
		props = core.Line_Props {
			weight      = required_enum(core.Line_Weight, fields, "weight", &ok),
			dash        = required_enum(core.Line_Dash, fields, "dash", &ok),
			color       = required_string(fields, "color", &ok),
			label       = required_string(fields, "label", &ok),
			points      = parse_line_ends(fields["points"], &ok),
			bends       = parse_line_bends(fields, &ok),
			label_at    = parse_label_offset(fields, &ok),
			decorations = parse_line_decorations(fields, &ok),
		}
	}

	return props, ok
}

// An absent `points` is nil and an empty list is carried; the core decides whether the shape may
// carry them ([OPS-10z]).
@(private = "file")
parse_vertices :: proc(fields: json.Object, ok: ^bool) -> Maybe([]core.Vertex) {
	if "points" not_in fields {
		return nil
	}

	entries, is_array := fields["points"].(json.Array)
	if !is_array {
		ok^ = false
		return nil
	}

	vertices := make([]core.Vertex, len(entries), context.temp_allocator)

	for entry, index in entries {
		vertex, is_object := entry.(json.Object)
		if !is_object || !has_names(vertex, {"x", "y"}) {
			ok^ = false
			return nil
		}

		vertices[index] = core.Vertex{required_number(vertex, "x", ok), required_number(vertex, "y", ok)}
	}

	return vertices
}

@(private = "file")
parse_label_offset :: proc(fields: json.Object, ok: ^bool) -> Maybe(core.Label_Offset) {
	if "label_at" not_in fields {
		return nil
	}

	offset, is_object := fields["label_at"].(json.Object)
	if !is_object || !has_names(offset, {"dx", "dy"}) {
		ok^ = false
		return nil
	}

	return core.Label_Offset{required_number(offset, "dx", ok), required_number(offset, "dy", ok)}
}

// A scale is `{amount, unit}`; the core judges their values ([SCALE-7]).
@(private = "file")
parse_scale :: proc(value: json.Value, ok: ^bool) -> core.Scale {
	fields, is_object := value.(json.Object)
	if !is_object || !has_names(fields, {"amount", "unit"}) {
		ok^ = false
		return {}
	}

	return core.Scale{amount = required_number(fields, "amount", ok), unit = required_string(fields, "unit", ok)}
}

// A frame's props carry a scale or leave it out; they take no `null` ([SCALE-4]).
@(private = "file")
optional_scale :: proc(fields: json.Object, name: string, ok: ^bool) -> Maybe(core.Scale) {
	if name not_in fields {
		return nil
	}

	return parse_scale(fields[name], ok)
}

// A `meta` patch lists a scale to set it, or `null` to clear it ([SCALE-3]).
@(private = "file")
listed_scale :: proc(fields: json.Object, name: string, ok: ^bool) -> Maybe(Maybe(core.Scale)) {
	if name not_in fields {
		return nil
	}

	cleared: Maybe(core.Scale)
	if _, is_null := fields[name].(json.Null); is_null {
		return cleared
	}

	return Maybe(core.Scale)(parse_scale(fields[name], ok))
}

// An absent `bends` is a line without bends.
@(private = "file")
parse_line_bends :: proc(fields: json.Object, ok: ^bool) -> []core.Line_Bend {
	if "bends" not_in fields {
		return nil
	}

	entries, is_array := fields["bends"].(json.Array)
	if !is_array {
		ok^ = false
		return nil
	}

	bends := make([]core.Line_Bend, len(entries), context.temp_allocator)

	for entry, index in entries {
		bend, is_object := entry.(json.Object)
		if !is_object || !has_names(bend, {"dx", "dy"}) {
			ok^ = false
			return nil
		}

		bends[index] = core.Line_Bend{required_number(bend, "dx", ok), required_number(bend, "dy", ok)}
	}

	return bends
}

// An absent or empty `decorations` is a line without any; the core refuses a repeated value ([OPS-13]).
@(private = "file")
parse_line_decorations :: proc(fields: json.Object, ok: ^bool) -> []core.Line_Decoration {
	if "decorations" not_in fields {
		return nil
	}

	entries, is_array := fields["decorations"].(json.Array)
	if !is_array {
		ok^ = false
		return nil
	}

	decorations := make([]core.Line_Decoration, len(entries), context.temp_allocator)

	for entry, index in entries {
		name, is_string := entry.(json.String)
		decoration, known := reflect.enum_from_name(core.Line_Decoration, name)
		if !is_string || !known {
			ok^ = false
			return nil
		}

		decorations[index] = decoration
	}

	return decorations
}

@(private = "file")
parse_line_ends :: proc(value: json.Value, ok: ^bool) -> []core.Line_End {
	entries, is_array := value.(json.Array)
	if !is_array {
		ok^ = false
		return nil
	}

	ends := make([]core.Line_End, len(entries), context.temp_allocator)

	for entry, index in entries {
		fields, is_object := entry.(json.Object)

		switch {
		case is_object && has_names(fields, {"dx", "dy"}):
			ends[index] = core.Free_End{required_number(fields, "dx", ok), required_number(fields, "dy", ok)}

		case is_object && has_names(fields, {"object"}):
			ends[index] = core.Attached_End{required_string(fields, "object", ok)}

		case:
			ok^ = false
			return nil
		}
	}

	return ends
}

// Whether `fields` names every `required` name and nothing outside `required` and `optional`.
@(private = "file")
has_names :: proc(fields: json.Object, required: []string, optional: []string = nil) -> bool {
	for name in required {
		if name not_in fields {
			return false
		}
	}

	present := len(required)
	for name in optional {
		if name in fields {
			present += 1
		}
	}

	return len(fields) == present
}

@(private = "file")
has_op_fields :: proc(fields: json.Object, envelope: Op_Envelope, names: ..string) -> bool {
	switch envelope {
	case .submitted:
		optional := 1 if "age_ms" in fields else 0
		if len(fields) != 2 + len(names) + optional || "op_id" not_in fields || "type" not_in fields {
			return false
		}

	case .batched:
		if len(fields) != 1 + len(names) || "type" not_in fields {
			return false
		}
	}

	for name in names {
		if name not_in fields {
			return false
		}
	}

	return true
}

@(private = "file")
has_only :: proc(fields: json.Object, allowed: []string) -> bool {
	outer: for name in fields {
		for candidate in allowed {
			if name == candidate {
				continue outer
			}
		}

		return false
	}

	return true
}

@(private = "file")
required_string :: proc(fields: json.Object, name: string, ok: ^bool) -> string {
	text, is_string := fields[name].(json.String)
	ok^ &&= is_string

	return text
}

@(private = "file")
required_bool :: proc(fields: json.Object, name: string, ok: ^bool) -> bool {
	value, is_bool := fields[name].(json.Boolean)
	ok^ &&= is_bool

	return value
}

@(private = "file")
optional_string :: proc(fields: json.Object, name: string, ok: ^bool) -> string {
	if name not_in fields {
		return ""
	}

	return required_string(fields, name, ok)
}

@(private = "file")
required_number :: proc(fields: json.Object, name: string, ok: ^bool) -> f64 {
	#partial switch typed in fields[name] {
	case json.Integer:
		return f64(typed)

	case json.Float:
		return typed
	}

	ok^ = false

	return 0
}

@(private = "file")
optional_number :: proc(fields: json.Object, name: string, ok: ^bool) -> Maybe(f64) {
	if name not_in fields {
		return nil
	}

	return required_number(fields, name, ok)
}

// The body parser reads every number as a float, so an integer field takes any integral value in range.
@(private = "file")
required_integer :: proc(fields: json.Object, name: string, ok: ^bool) -> int {
	#partial switch typed in fields[name] {
	case json.Integer:
		return int(typed)

	case json.Float:
		if typed == math.trunc(typed) && f64(min(int)) <= typed && typed < -f64(min(int)) {
			return int(typed)
		}
	}

	ok^ = false

	return 0
}

@(private = "file")
optional_integer :: proc(fields: json.Object, name: string, ok: ^bool) -> Maybe(int) {
	if name not_in fields {
		return nil
	}

	return required_integer(fields, name, ok)
}

// [OPS-19]: only the z an op carries is judged, never one already stored.
@(private = "file")
optional_z :: proc(fields: json.Object, ok: ^bool) -> Maybe(int) {
	z := optional_integer(fields, "z", ok)
	if carried, has_z := z.?; has_z {
		ok^ &&= -core.Z_LIMIT <= carried && carried <= core.Z_LIMIT
	}

	return z
}

@(private = "file")
optional_enum :: proc($Enum: typeid, fields: json.Object, name: string, ok: ^bool) -> Maybe(Enum) {
	if name not_in fields {
		return nil
	}

	return required_enum(Enum, fields, name, ok)
}

@(private = "file")
required_enum :: proc($Enum: typeid, fields: json.Object, name: string, ok: ^bool) -> Enum {
	text, is_string := fields[name].(json.String)
	value, known := reflect.enum_from_name(Enum, text)
	ok^ &&= is_string && known

	return value
}
