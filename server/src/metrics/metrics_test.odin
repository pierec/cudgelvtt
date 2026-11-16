package metrics

import "core:strings"
import "core:testing"

@(test)
samples_render_as_prometheus_text :: proc(t: ^testing.T) {
	builder := strings.builder_make(context.temp_allocator)

	write_exposition(&builder, {{"cudgelvtt_chambers_loaded", .gauge, "Chambers in memory now.", 3}, {"cudgelvtt_ops_lost_total", .counter, "Applied ops dropped without being written.", 1}})

	testing.expect_value(t, strings.to_string(builder), "# HELP cudgelvtt_chambers_loaded Chambers in memory now.\n# TYPE cudgelvtt_chambers_loaded gauge\ncudgelvtt_chambers_loaded 3\n# HELP cudgelvtt_ops_lost_total Applied ops dropped without being written.\n# TYPE cudgelvtt_ops_lost_total counter\ncudgelvtt_ops_lost_total 1\n")
}

@(test)
collectors_contribute_in_their_order :: proc(t: ^testing.T) {
	first :: proc(user_data: rawptr, samples: ^[dynamic]Metric) {
		append(samples, Metric{"first", .gauge, "First.", (^int)(user_data)^})
	}

	second :: proc(_: rawptr, samples: ^[dynamic]Metric) {
		append(samples, Metric{"second", .counter, "Second.", 2}, Metric{"third", .counter, "Third.", 3})
	}

	value := 1
	samples := collect({{first, &value}, {second, nil}}, context.temp_allocator)

	testing.expect_value(t, len(samples), 3)
	if len(samples) == 3 {
		testing.expect_value(t, samples[0], Metric{"first", .gauge, "First.", 1})
		testing.expect_value(t, samples[1].name, "second")
		testing.expect_value(t, samples[2].name, "third")
	}
}
