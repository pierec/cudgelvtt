package web

import "core:testing"

import "../metrics"

@(test)
the_build_info_is_one_labelled_with_the_version :: proc(t: ^testing.T) {
	samples := metrics.collect({{collect_build_info, nil}}, context.temp_allocator)

	testing.expect_value(t, len(samples), 1)
	if len(samples) == 1 {
		testing.expect_value(t, samples[0], metrics.Metric{name = "cudgelvtt_build_info", type = .gauge, help = "The build serving, labelled with its version.", value = 1, label = {name = "version", value = VERSION}})
	}
}
