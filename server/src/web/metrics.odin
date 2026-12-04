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
serve_metrics :: proc(collectors: []metrics.Collector, endpoint: net.Endpoint, limits: httpd.Limits) -> net.Network_Error {
	server := new(httpd.Server)
	kept := new_clone(slice.clone(collectors))
	server^ = httpd.Server{handler = handle_metrics_request, user_data = kept, new_request_id = new_request_id, limits = limits}
	httpd.listen(server, endpoint) or_return

	logfmt.info("metrics_listening", {"address", net.endpoint_to_string(endpoint, context.temp_allocator)})

	thread.create_and_start_with_poly_data(server, httpd.serve, init_context = context)

	return nil
}

// The chambers in memory, their residency changes, their open event streams and the ops they applied.
collect_metrics :: proc(user_data: rawptr, samples: ^[dynamic]metrics.Metric) {
	residency := core.residency_stats((^core.Chambers)(user_data))

	append(samples, metrics.Metric{name = "cudgelvtt_chambers_loaded", type = .gauge, help = "Chambers in memory now.", value = residency.chambers_loaded})
	append(samples, metrics.Metric{name = "cudgelvtt_chamber_loads_total", type = .counter, help = "Chambers loaded from storage.", value = sync.atomic_load(&chamber_loads)})
	append(samples, metrics.Metric{name = "cudgelvtt_chamber_unloads_total", type = .counter, help = "Idle chambers unloaded.", value = sync.atomic_load(&chamber_unloads)})
	append(samples, metrics.Metric{name = "cudgelvtt_chamber_evictions_total", type = .counter, help = "Idle chambers evicted over a limit.", value = sync.atomic_load(&chamber_evictions)})
	append(samples, metrics.Metric{name = "cudgelvtt_loaded_bytes", type = .gauge, help = "Estimated bytes of the chambers in memory.", value = residency.loaded_bytes})
	append(samples, metrics.Metric{name = "cudgelvtt_subscribers", type = .gauge, help = "Open event streams across all chambers.", value = sync.atomic_load(&subscribers)})
	append(samples, metrics.Metric{name = "cudgelvtt_ops_applied_total", type = .counter, help = "Ops given a seq.", value = sync.atomic_load(&ops_applied)})
}

// The version serving, as a constant 1 labelled with it, the one labelled metric.
collect_build_info :: proc(_: rawptr, samples: ^[dynamic]metrics.Metric) {
	append(samples, metrics.Metric{name = "cudgelvtt_build_info", type = .gauge, help = "The build serving, labelled with its version.", value = 1, label = {name = "version", value = VERSION}})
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
