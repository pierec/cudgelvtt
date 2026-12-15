package main

import "core:crypto"
import "core:fmt"
import "core:log"
import "core:net"
import "core:os"
import "core:slice"
import "core:time"

import "core"
import "httpd"
import "logfmt"
import "metrics"
import "store"
import "web"

DEFAULT_CONFIG_PATH :: "cudgelvtt.conf"
LOAD_BUSY_TIMEOUT_MS :: 1000

// The one sink and the logger every thread starts with, installed before any thread starts.
// Until the config names its level, only startup errors are written.
log_sink := logfmt.Sink{lowest_level = .Error}
log_background := logfmt.Scope{sink = &log_sink}

main :: proc() {
	log_sink.output = os.stderr
	context.logger = logfmt.logger(&log_background)

	if slice.contains(os.args[1:], "--version") {
		fmt.println("cudgelvtt", web.VERSION)
		os.exit(0)
	}

	config, set_keys := load_config()
	if failure := config_check(config); failure.problem != .none {
		exit_config_error(failure)
	}

	log_sink.lowest_level = logger_level(config.log_level)
	context.logger = logfmt.logger(&log_background)

	for key in config_keys_without_effect(config, set_keys, context.temp_allocator) {
		logfmt.warn("config_key_without_effect", {"key", key})
	}

	address := net.parse_address(config.listen_host)
	metrics_address := net.parse_address(config.metrics_host)

	chamber_store: store.Store
	store.store_init(&chamber_store, config.data_dir)
	chamber_store.read_busy_timeout_ms = LOAD_BUSY_TIMEOUT_MS

	// [PER-8]: older chamber databases are upgraded before either listener opens.
	if !store.upgrade_chambers(&chamber_store) {
		exit_with("data_dir_unreadable", {"data_dir", config.data_dir})
	}

	store.writer_start(&chamber_store, config.flush_interval_seconds, config.op_log_retain_bytes)

	residency := core.Residency {
		idle_unload         = seconds_duration(config.idle_unload_seconds),
		max_loaded_chambers = config.max_loaded_chambers,
		max_loaded_bytes    = config.max_loaded_bytes,
		report              = web.report_residency,
	}

	chambers: core.Chambers
	if !core.chambers_init(&chambers, store.storage_port(&chamber_store), config.quotas, crypto.rand_bytes, time.now, residency, report = web.log_activity) {
		exit_with("data_dir_unreadable", {"data_dir", config.data_dir})
	}

	core.install_event_renderer(&chambers, web.sse_event_renderer())

	session_secret, secret_ok := store.load_server_secret(config.data_dir, crypto.rand_bytes)
	if !secret_ok {
		exit_with("server_secret_unreadable", {"data_dir", config.data_dir})
	}

	limits := connection_limits(config)

	if config.metrics_enable {
		collectors := []metrics.Collector{{web.collect_build_info, nil}, {web.collect_metrics, &chambers}, {store.collect_metrics, nil}}
		serve_metrics(collectors, net.Endpoint{metrics_address, config.metrics_port}, limits)
	}

	gate := core.creation_gate(config.creation_mode, config.creation_danake)
	web_config := web.Web_Config {
		public_base_url           = config.public_base_url,
		session_secret            = session_secret,
		session_ttl_seconds       = config.session_ttl_seconds,
		keepalive_seconds         = config.keepalive_seconds,
		sse_write_timeout_seconds = config.sse_write_timeout_seconds,
		source_url                = config.landing_source_url,
		limits                    = limits,
	}
	endpoint := net.Endpoint{address, config.listen_port}
	core.sweep_start(&chambers, web.CHAMBER_SWEEP_INTERVAL)
	stopping := Stopping{&chamber_store, &chambers}
	if err := web.serve(&chambers, gate, web_config, endpoint, web.Stop_Handler{&stopping, stop_server}); err != nil {
		exit_with("server_listen_failed", {"reason", fmt.tprintf("cannot listen on %s:%d: %v", config.listen_host, config.listen_port, err)})
	}
}

// Bound before the public listener, so a server that cannot expose its metrics never serves.
serve_metrics :: proc(collectors: []metrics.Collector, endpoint: net.Endpoint, limits: httpd.Limits) {
	if err := web.serve_metrics(collectors, endpoint, limits); err != nil {
		exit_with("metrics_listen_failed", {"reason", fmt.tprintf("cannot listen on %s: %v", net.endpoint_to_string(endpoint, context.temp_allocator), err)})
	}
}

// Both listeners hold their peers to the same limits.
connection_limits :: proc(config: Config) -> httpd.Limits {
	return httpd.Limits {
		read     = seconds_duration(config.read_timeout_seconds),
		head     = seconds_duration(config.head_timeout_seconds),
		body     = seconds_duration(config.body_timeout_seconds),
		response = seconds_duration(config.response_timeout_seconds),
	}
}

seconds_duration :: proc(seconds: f64) -> time.Duration {
	return time.Duration(seconds * f64(time.Second))
}

Stopping :: struct {
	store:    ^store.Store,
	chambers: ^core.Chambers,
}

// Storage gets the full state of every chamber still behind it before the writer's last pass,
// which writes them with the ops still queued ([PER-2h]).
stop_server :: proc(user_data: rawptr) -> ! {
	stopping := (^Stopping)(user_data)

	store.writer_hold_last_take(stopping.store)
	core.hand_over_full_states(stopping.chambers)

	ops_lost := store.writer_stop(stopping.store)
	os.exit(1 if ops_lost > 0 else 0)
}

// The config, and the keys the file or the environment set.
load_config :: proc() -> (config: Config, set_keys: []string) {
	config = config_default()
	set := make([dynamic]string)

	if text, found := read_config_file(config_path()); found {
		if failure := config_apply_text(&config, text, &set); failure.problem != .none {
			exit_config_error(failure)
		}
	}

	for entry in CONFIG_KEYS {
		value, found := os.lookup_env(config_env_name(entry.name), context.allocator)

		if found {
			if failure := config_set(&config, entry.name, value); failure.problem != .none {
				exit_config_error(failure)
			}

			append(&set, entry.name)
		}
	}

	return config, set[:]
}

config_path :: proc() -> string {
	path := DEFAULT_CONFIG_PATH
	args := os.args[1:]

	for index := 0; index < len(args); index += 1 {
		if args[index] != "--config" {
			exit_with("argument_unknown", {"argument", args[index]})
		}

		if index + 1 == len(args) {
			exit_with("config_path_missing", {"argument", "--config"})
		}

		index += 1
		path = args[index]
	}

	return path
}

read_config_file :: proc(path: string) -> (text: string, found: bool) {
	data, err := os.read_entire_file(path, context.allocator)

	if err == os.General_Error.Not_Exist {
		return "", false
	}

	if err != nil {
		exit_with("config_unreadable", {"path", path}, {"reason", fmt.tprint(err)})
	}

	return string(data), true
}

exit_config_error :: proc(failure: Config_Error) -> ! {
	if failure.problem == .unknown_key {
		exit_with("config_key_unknown", {"key", failure.key})
	}

	exit_with("config_value_invalid", {"key", failure.key})
}

// Startup errors are logged at error, so they are written whatever the configured level.
exit_with :: proc(event: string, fields: ..logfmt.Field) -> ! {
	logfmt.error(event, ..fields)
	os.exit(1)
}

logger_level :: proc(level: Log_Level) -> log.Level {
	switch level {
	case .debug:
		return .Debug

	case .info:
		return .Info

	case .warn:
		return .Warning

	case .error:
		return .Error
	}

	return .Info
}
