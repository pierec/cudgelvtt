package metrics

import "core:strings"
import "core:testing"

@(test)
samples_render_as_prometheus_text :: proc(t: ^testing.T) {
	builder := strings.builder_make(context.temp_allocator)

	write_exposition(&builder, {{name = "cudgelvtt_chambers_loaded", type = .gauge, help = "Chambers in memory now.", value = 3}, {name = "cudgelvtt_ops_lost_total", type = .counter, help = "Applied ops dropped without being written.", value = 1}})

	testing.expect_value(t, strings.to_string(builder), "# HELP cudgelvtt_chambers_loaded Chambers in memory now.\n# TYPE cudgelvtt_chambers_loaded gauge\ncudgelvtt_chambers_loaded 3\n# HELP cudgelvtt_ops_lost_total Applied ops dropped without being written.\n# TYPE cudgelvtt_ops_lost_total counter\ncudgelvtt_ops_lost_total 1\n")
}

@(test)
collectors_contribute_in_their_order :: proc(t: ^testing.T) {
	first :: proc(user_data: rawptr, samples: ^[dynamic]Metric) {
		append(samples, Metric{name = "first", type = .gauge, help = "First.", value = (^int)(user_data)^})
	}

	second :: proc(_: rawptr, samples: ^[dynamic]Metric) {
		append(samples, Metric{name = "second", type = .counter, help = "Second.", value = 2}, Metric{name = "third", type = .counter, help = "Third.", value = 3})
	}

	value := 1
	samples := collect({{first, &value}, {second, nil}}, context.temp_allocator)

	testing.expect_value(t, len(samples), 3)
	if len(samples) == 3 {
		testing.expect_value(t, samples[0], Metric{name = "first", type = .gauge, help = "First.", value = 1})
		testing.expect_value(t, samples[1].name, "second")
		testing.expect_value(t, samples[2].name, "third")
	}
}

@(test)
a_labelled_sample_names_its_label :: proc(t: ^testing.T) {
	builder := strings.builder_make(context.temp_allocator)

	write_exposition(&builder, {{name = "cudgelvtt_build_info", type = .gauge, help = "The build serving, by version.", value = 1, label = {name = "version", value = "1.0.0+32ac219.dirty"}}})

	testing.expect_value(t, strings.to_string(builder), "# HELP cudgelvtt_build_info The build serving, by version.\n# TYPE cudgelvtt_build_info gauge\ncudgelvtt_build_info{version=\"1.0.0+32ac219.dirty\"} 1\n")
}

@(test)
a_label_value_escapes_backslash_quote_and_line_feed :: proc(t: ^testing.T) {
	builder := strings.builder_make(context.temp_allocator)

	write_exposition(&builder, {{name = "info", type = .gauge, help = "Info.", value = 1, label = {name = "version", value = "a\\b\"c\nd"}}})

	testing.expect_value(t, strings.to_string(builder), "# HELP info Info.\n# TYPE info gauge\ninfo{version=\"a\\\\b\\\"c\\nd\"} 1\n")
}
