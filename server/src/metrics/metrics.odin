// Package metrics is the server's operator metrics, a concern of every package like the log. Each
// package keeps its own counts and contributes their samples through a collector; the exposition
// lists every collector's samples in the Prometheus text format 0.0.4 ([CONF-6]).
package metrics

import "core:fmt"
import "core:strings"

CONTENT_TYPE :: "text/plain; version=0.0.4; charset=utf-8"

Type :: enum {
	counter,
	gauge,
}

// An unlabelled sample, so no metric can name a chamber, a member or an address.
Metric :: struct {
	name:  string,
	type:  Type,
	help:  string,
	value: int,
}

// Appends the package's samples as they read now.
Collect :: #type proc(user_data: rawptr, samples: ^[dynamic]Metric)

Collector :: struct {
	collect:   Collect,
	user_data: rawptr,
}

collect :: proc(collectors: []Collector, allocator := context.allocator) -> []Metric {
	samples := make([dynamic]Metric, allocator)

	for collector in collectors {
		collector.collect(collector.user_data, &samples)
	}

	return samples[:]
}

// A help line, a type line and one sample per metric.
write_exposition :: proc(builder: ^strings.Builder, samples: []Metric) {
	for metric in samples {
		fmt.sbprintf(builder, "# HELP %s %s\n", metric.name, metric.help)
		fmt.sbprintf(builder, "# TYPE %s %v\n", metric.name, metric.type)
		fmt.sbprintf(builder, "%s %d\n", metric.name, metric.value)
	}
}
