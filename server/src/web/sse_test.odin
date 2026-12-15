package web

import "core:mem"
import "core:strings"
import "core:testing"

import "../core"

@(test)
rendering_a_frame_leaves_the_temp_allocator_alone :: proc(t: ^testing.T) {
	scratch := strings.builder_make(context.allocator)
	defer strings.builder_destroy(&scratch)

	context.temp_allocator = mem.panic_allocator()

	frame := sse_render_frame(&scratch, "presence", nil, presence_wire(core.Presence_Update{.leave, "c1", "Alice", 1}))

	testing.expect_value(t, string(frame), "event: presence\ndata: {\"status\":\"leave\",\"client_id\":\"c1\",\"name\":\"Alice\",\"count\":1}\n\n")
}

@(test)
an_op_frame_carries_its_seq_as_the_sse_id :: proc(t: ^testing.T) {
	scratch := strings.builder_make(context.temp_allocator)

	body := Op_Event_Body{7, "c1", op_wire(core.Op{op_id = "o1", type = .meta, meta = core.Meta_Patch{name = "Hall"}}, context.temp_allocator), nil, []string{}}
	frame := string(sse_render_frame(&scratch, "op", 7, body))

	testing.expect(t, strings.has_prefix(frame, "id: 7\nevent: op\ndata: {"))
	testing.expect(t, strings.has_suffix(frame, "\"effects\":[],\"deleted\":[]}\n\n"))
}

@(test)
an_op_frame_names_the_children_a_delete_removed :: proc(t: ^testing.T) {
	scratch := strings.builder_make(context.temp_allocator)

	op := op_wire(core.Op{op_id = "o1", type = .delete, id = "hall"}, context.temp_allocator)
	body := Op_Event_Body{7, "c1", op, nil, []string{"scrap"}}
	frame := string(sse_render_frame(&scratch, "op", 7, body))

	testing.expect(t, strings.contains(frame, `"deleted":["scrap"]`), frame)
}

@(test)
the_event_renderer_reports_the_size_of_the_frame_it_makes :: proc(t: ^testing.T) {
	renderer := sse_event_renderer()
	rendered, bytes := renderer.render(core.Presence_Update{.leave, "c1", "Alice", 1})
	defer renderer.release(rendered)

	frame := (^Sse_Frame)(rendered)
	testing.expect_value(t, bytes, len(frame.bytes))
	testing.expect_value(t, frame.references, 1)
	testing.expect_value(t, renderer.max_op_event_bytes, SSE_MAX_QUEUED_BYTES)
}

@(test)
a_line_conversion_is_sent_as_the_lines_ends :: proc(t: ^testing.T) {
	ends := []core.Line_End{core.Free_End{110, 90}, core.Attached_End{"scrap"}}
	effects := []core.Effect{{"rope", core.Line_Conversion{ends}}, {"chest", core.Object_Patch{parent = "", x = 140, y = 120}}}

	renderer := sse_event_renderer()
	rendered, _ := renderer.render(core.Op_Applied{7, "c1", core.Op{op_id = "o1", type = .delete, id = "hall"}, effects})
	defer renderer.release(rendered)

	frame := string((^Sse_Frame)(rendered).bytes)
	expected := `"effects":[{"id":"rope","points":[{"dx":110,"dy":90},{"object":"scrap"}]},{"id":"chest","patch":{"parent":"","x":140,"y":120}}]`
	testing.expect(t, strings.contains(frame, expected), frame)
}
