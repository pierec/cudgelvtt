package web

import "core:net"
import "core:slice"
import "core:sync"
import "core:thread"

import "../core"
import "../httpd"
import "../logfmt"
import "../metrics"

METRICS_PATH :: "/metrics"

@(private = "file")
chamber_loads: int

@(private = "file")
chamber_unloads: int

@(private = "file")
chamber_evictions: int

@(private = "file")
subscribers: int

@(private = "file")
ops_applied: int

// Opens the metrics listener ([CONF-5b]) and serves it on a thread of its own for the rest of
// the process. It answers only `GET /metrics`, so it shares nothing with the public routes.
serve_metrics :: proc(collectors: []metrics.Collector, endpoint: net.Endpoint) -> net.Network_Error {
	server := new(httpd.Server)
	kept := new_clone(slice.clone(collectors))
	server^ = httpd.Server{handler = handle_metrics_request, user_data = kept, new_request_id = new_request_id}
	httpd.listen(server, endpoint) or_return

	logfmt.info("metrics_listening", {"address", net.endpoint_to_string(endpoint, context.temp_allocator)})

	thread.create_and_start_with_poly_data(server, httpd.serve, init_context = context)

	return nil
}

// The chambers in memory, their residency changes, their open event streams and the ops they applied.
collect_metrics :: proc(user_data: rawptr, samples: ^[dynamic]metrics.Metric) {
	residency := core.residency_stats((^core.Chambers)(user_data))

	append(samples, metrics.Metric{"cudgelvtt_chambers_loaded", .gauge, "Chambers in memory now.", residency.chambers_loaded})
	append(samples, metrics.Metric{"cudgelvtt_chamber_loads_total", .counter, "Chambers loaded from storage.", sync.atomic_load(&chamber_loads)})
	append(samples, metrics.Metric{"cudgelvtt_chamber_unloads_total", .counter, "Idle chambers unloaded.", sync.atomic_load(&chamber_unloads)})
	append(samples, metrics.Metric{"cudgelvtt_chamber_evictions_total", .counter, "Idle chambers evicted over a limit.", sync.atomic_load(&chamber_evictions)})
	append(samples, metrics.Metric{"cudgelvtt_loaded_bytes", .gauge, "Estimated bytes of the chambers in memory.", residency.loaded_bytes})
	append(samples, metrics.Metric{"cudgelvtt_subscribers", .gauge, "Open event streams across all chambers.", sync.atomic_load(&subscribers)})
	append(samples, metrics.Metric{"cudgelvtt_ops_applied_total", .counter, "Ops given a seq.", sync.atomic_load(&ops_applied)})
}

@(private)
count_residency :: proc(change: core.Residency_Change) {
	switch change {
	case .loaded:
		sync.atomic_add(&chamber_loads, 1)

	case .unloaded:
		sync.atomic_add(&chamber_unloads, 1)

	case .evicted:
		sync.atomic_add(&chamber_evictions, 1)
	}
}

@(private)
count_subscribers :: proc(delta: int) {
	sync.atomic_add(&subscribers, delta)
}

@(private)
count_applied_op :: proc() {
	sync.atomic_add(&ops_applied, 1)
}

@(private = "file")
handle_metrics_request :: proc(user_data: rawptr, request: ^httpd.Request, response: ^httpd.Response) {
	if request.path != METRICS_PATH || !(request.method == "GET" || request.is_head) {
		respond_error(response, "not_found", .Not_Found)
		return
	}

	httpd.set_header(response, "content-type", metrics.CONTENT_TYPE)
	metrics.write_exposition(&response.body, metrics.collect((^[]metrics.Collector)(user_data)^, context.temp_allocator))
}
