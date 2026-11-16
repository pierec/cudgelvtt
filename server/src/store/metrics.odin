package store

import "core:sync"

import "../metrics"

@(private = "file")
ops_written: int

@(private = "file")
ops_lost: int

@(private)
count_settled_ops :: proc(written, lost: int) {
	sync.atomic_add(&ops_written, written)
	sync.atomic_add(&ops_lost, lost)
}

collect_metrics :: proc(_: rawptr, samples: ^[dynamic]metrics.Metric) {
	append(samples, metrics.Metric{"cudgelvtt_ops_written_total", .counter, "Applied ops written to storage.", sync.atomic_load(&ops_written)})
	append(samples, metrics.Metric{"cudgelvtt_ops_lost_total", .counter, "Applied ops dropped without being written.", sync.atomic_load(&ops_lost)})
}
