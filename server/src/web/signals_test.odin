package web

import "core:encoding/json"
import "core:testing"

import "../core"

@(private = "file")
parsed_beckon :: proc(t: ^testing.T, body: string) -> (core.Beckon_Target, bool) {
	fields, ok := parse_json_object(body)
	testing.expect(t, ok)

	return parse_beckon_target(fields)
}

@(test)
a_beckon_body_maps_to_one_target :: proc(t: ^testing.T) {
	object, object_ok := parsed_beckon(t, `{"id":"well","x":10.125,"y":20,"w":30,"h":40}`)
	testing.expect(t, object_ok)
	testing.expect_value(t, object.id.? or_else "", "well")
	testing.expect_value(t, object.x, 10.125)
	testing.expect_value(t, object.h, 40)

	point, point_ok := parsed_beckon(t, `{"x":40,"y":30,"w":0,"h":0}`)
	testing.expect(t, point_ok)
	testing.expect(t, point.id == nil)

	empty, empty_ok := parsed_beckon(t, `{"id":"","x":1,"y":2,"w":1,"h":1}`)
	testing.expect(t, empty_ok)
	testing.expect_value(t, empty.id.? or_else "absent", "")
}

@(test)
a_beckon_body_of_another_shape_is_refused :: proc(t: ^testing.T) {
	bodies := []string {
		`{"x":1,"y":2,"w":0}`,
		`{"x":1,"y":2,"w":0,"h":0,"z":1}`,
		`{"x":"1","y":2,"w":0,"h":0}`,
		`{"id":5,"x":1,"y":2,"w":1,"h":1}`,
		`{"id":"a","x":1,"y":2,"w":1,"z":1}`,
		`{"x":null,"y":2,"w":0,"h":0}`,
	}

	for body in bodies {
		_, ok := parsed_beckon(t, body)
		testing.expectf(t, !ok, "%s was mapped to a target", body)
	}
}

@(private = "file")
parsed_signal :: proc(t: ^testing.T, body: string) -> (core.Signal, bool) {
	fields, ok := parse_json_object(body)
	testing.expect(t, ok)

	return parse_signal(fields)
}

@(test)
a_beckon_signal_maps_to_its_target :: proc(t: ^testing.T) {
	incoming, ok := parsed_signal(t, `{"type":"beckon","target":{"id":"well","x":10.125,"y":20,"w":30,"h":40}}`)
	testing.expect(t, ok)

	beckon, is_beckon := incoming.(core.Beckon)
	testing.expect(t, is_beckon)
	testing.expect_value(t, beckon.target.id.? or_else "", "well")
	testing.expect_value(t, beckon.target.x, 10.125)
}

@(test)
a_signal_envelope_of_another_shape_is_refused :: proc(t: ^testing.T) {
	bodies := []string {
		`{"target":{"x":1,"y":2,"w":0,"h":0}}`,
		`{"type":5,"target":{"x":1,"y":2,"w":0,"h":0}}`,
		`{"type":null,"target":{"x":1,"y":2,"w":0,"h":0}}`,
		`{"type":"wave","target":{"x":1,"y":2,"w":0,"h":0}}`,
		`{"type":"beckon"}`,
		`{"type":"beckon","target":{"x":1,"y":2,"w":0,"h":0},"extra":1}`,
		`{"type":"beckon","target":"here"}`,
		`{"type":"beckon","target":[1,2,0,0]}`,
		`{"type":"beckon","target":{"x":1,"y":2,"w":0}}`,
		`{"type":"beckon","x":1,"y":2,"w":0,"h":0}`,
	}

	for body in bodies {
		_, ok := parsed_signal(t, body)
		testing.expectf(t, !ok, "%s was mapped to a signal", body)
	}
}

@(test)
a_beckon_event_omits_the_id_of_a_point :: proc(t: ^testing.T) {
	point := beckon_event_body(core.Beckon_Sent{"client-a", "Alice", core.Beckon_Target{x = 40, y = 30}})
	encoded, _ := json.marshal(point, {}, context.temp_allocator)
	testing.expect_value(t, string(encoded), `{"client_id":"client-a","name":"Alice","target":{"x":40,"y":30,"w":0,"h":0}}`)

	object := beckon_event_body(core.Beckon_Sent{"client-a", "Alice", core.Beckon_Target{id = "well", x = 10.125, y = 20, w = 30, h = 40}})
	encoded, _ = json.marshal(object, {}, context.temp_allocator)
	testing.expect_value(t, string(encoded), `{"client_id":"client-a","name":"Alice","target":{"id":"well","x":10.125,"y":20,"w":30,"h":40}}`)
}
