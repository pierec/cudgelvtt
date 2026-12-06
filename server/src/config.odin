package main

import "core:math"
import "core:net"
import "core:strconv"
import "core:strings"

import "core"
import "web"

Log_Level :: enum {
	debug,
	info,
	warn,
	error,
}

Config :: struct {
	listen_host:               string,
	listen_port:               int,
	data_dir:                  string,
	public_base_url:           string,
	quotas:                    core.Quotas,
	idle_unload_seconds:       f64,
	max_loaded_chambers:       int,
	max_loaded_bytes:          int,
	keepalive_seconds:         f64,
	sse_write_timeout_seconds: f64,
	read_timeout_seconds:      f64,
	head_timeout_seconds:      f64,
	body_timeout_seconds:      f64,
	response_timeout_seconds:  f64,
	session_ttl_seconds:       int,
	op_log_retain_bytes:       int,
	op_log_retain:             int, // withdrawn ([PER-4b]): still checked as a count, read by nothing
	flush_interval_seconds:    f64,
	log_level:                 Log_Level,
	metrics_enable:            bool,
	metrics_host:              string,
	metrics_port:              int,
	creation_mode:             core.Creation_Mode,
	creation_danake:           string,
	landing_source_url:        string,
}

Config_Value_Kind :: enum {
	text,
	required_text,
	address,
	port,
	count,
	seconds,
	log_level,
	boolean,
	creation_mode,
}

Config_Key :: struct {
	name:   string,
	offset: uintptr,
	kind:   Config_Value_Kind,
}

CONFIG_KEYS := [?]Config_Key {
	{"listen.host", offset_of(Config, listen_host), .address},
	{"listen.port", offset_of(Config, listen_port), .port},
	{"data_dir", offset_of(Config, data_dir), .required_text},
	{"public_base_url", offset_of(Config, public_base_url), .text},
	{"quotas.objects_per_chamber", offset_of(Config, quotas) + offset_of(core.Quotas, objects_per_chamber), .count},
	{"quotas.op_payload_bytes", offset_of(Config, quotas) + offset_of(core.Quotas, op_payload_bytes), .count},
	{"quotas.image_bytes", offset_of(Config, quotas) + offset_of(core.Quotas, image_bytes), .count},
	{"quotas.image_pixels", offset_of(Config, quotas) + offset_of(core.Quotas, image_pixels), .count},
	{"quotas.chamber_images_bytes", offset_of(Config, quotas) + offset_of(core.Quotas, chamber_images_bytes), .count},
	{"quotas.subscribers_per_chamber", offset_of(Config, quotas) + offset_of(core.Quotas, subscribers_per_chamber), .count},
	{"quotas.chambers", offset_of(Config, quotas) + offset_of(core.Quotas, chambers), .count},
	{"quotas.chamber_state_bytes", offset_of(Config, quotas) + offset_of(core.Quotas, chamber_state_bytes), .count},
	{"quotas.revert_bytes", offset_of(Config, quotas) + offset_of(core.Quotas, revert_bytes), .count},
	{"idle_unload_seconds", offset_of(Config, idle_unload_seconds), .seconds},
	{"max_loaded_chambers", offset_of(Config, max_loaded_chambers), .count},
	{"max_loaded_bytes", offset_of(Config, max_loaded_bytes), .count},
	{"keepalive_seconds", offset_of(Config, keepalive_seconds), .seconds},
	{"sse_write_timeout_seconds", offset_of(Config, sse_write_timeout_seconds), .seconds},
	{"read_timeout_seconds", offset_of(Config, read_timeout_seconds), .seconds},
	{"head_timeout_seconds", offset_of(Config, head_timeout_seconds), .seconds},
	{"body_timeout_seconds", offset_of(Config, body_timeout_seconds), .seconds},
	{"response_timeout_seconds", offset_of(Config, response_timeout_seconds), .seconds},
	{"session_ttl_seconds", offset_of(Config, session_ttl_seconds), .count},
	{"op_log_retain_bytes", offset_of(Config, op_log_retain_bytes), .count},
	{"op_log_retain", offset_of(Config, op_log_retain), .count},
	{"flush_interval_seconds", offset_of(Config, flush_interval_seconds), .seconds},
	{"log_level", offset_of(Config, log_level), .log_level},
	{"metrics.enable", offset_of(Config, metrics_enable), .boolean},
	{"metrics.host", offset_of(Config, metrics_host), .address},
	{"metrics.port", offset_of(Config, metrics_port), .port},
	{"creation.mode", offset_of(Config, creation_mode), .creation_mode},
	{"creation.danake", offset_of(Config, creation_danake), .text},
	{"landing.source_url", offset_of(Config, landing_source_url), .text},
}

// A key that only matters while a condition holds ([CONF-3]); set otherwise, it is checked but has no effect.
// A withdrawn key is never in effect.
Dependent_Key :: struct {
	name:      string,
	in_effect: proc(config: Config) -> bool,
}

DEPENDENT_KEYS := [?]Dependent_Key {
	{"metrics.host", proc(config: Config) -> bool {return config.metrics_enable}},
	{"metrics.port", proc(config: Config) -> bool {return config.metrics_enable}},
	{"creation.danake", proc(config: Config) -> bool {return config.creation_mode == .danake}},
	{"op_log_retain", proc(_: Config) -> bool {return false}},
}

Config_Problem :: enum {
	none,
	unknown_key,
	invalid_value,
}

Config_Error :: struct {
	key:     string,
	problem: Config_Problem,
}

MAX_COUNT_DIGITS :: 18
MAX_PORT :: 65535

config_default :: proc() -> Config {
	return Config {
		listen_host = "0.0.0.0",
		listen_port = 8080,
		data_dir = "./data",
		public_base_url = "",
		quotas = core.Quotas {
			objects_per_chamber = 10000,
			op_payload_bytes = 262144,
			image_bytes = 10485760,
			image_pixels = 67108864,
			chamber_images_bytes = 524288000,
			subscribers_per_chamber = 32,
			chambers = 1000,
			chamber_state_bytes = 16777216,
			revert_bytes = 33554432,
		},
		idle_unload_seconds = 900,
		max_loaded_chambers = 64,
		max_loaded_bytes = 536870912,
		keepalive_seconds = 20,
		sse_write_timeout_seconds = 10,
		read_timeout_seconds = 15,
		head_timeout_seconds = 10,
		body_timeout_seconds = 120,
		response_timeout_seconds = 120,
		session_ttl_seconds = 2592000,
		op_log_retain_bytes = 67108864,
		flush_interval_seconds = 0.1,
		log_level = .info,
		metrics_enable = false,
		metrics_host = "127.0.0.1",
		metrics_port = 9464,
		creation_mode = .free,
		creation_danake = "",
		landing_source_url = "https://github.com/pierec/cudgelvtt",
	}
}

config_env_name :: proc(key: string, allocator := context.allocator) -> string {
	underscored, _ := strings.replace_all(key, ".", "_", context.temp_allocator)
	return strings.concatenate({"VTT_", strings.to_upper(underscored, context.temp_allocator)}, allocator)
}

config_set :: proc(config: ^Config, key, value: string) -> Config_Error {
	for entry in CONFIG_KEYS {
		if entry.name == key {
			target := rawptr(uintptr(config) + entry.offset)

			if !config_store_value(target, entry.kind, value) {
				return {key, .invalid_value}
			}

			return {}
		}
	}

	return {key, .unknown_key}
}

// Checks what no single value can: values that must fit together ([CONF-8b]).
config_check :: proc(config: Config) -> Config_Error {
	if !core.operator_danake_valid(config.creation_mode, config.creation_danake) {
		return {"creation.danake", .invalid_value}
	}

	if !web.source_url_valid(config.landing_source_url) {
		return {"landing.source_url", .invalid_value}
	}

	return {}
}

// The dependent keys among those set that have no effect under the rest of the config.
config_keys_without_effect :: proc(config: Config, set_keys: []string, allocator := context.allocator) -> []string {
	idle := make([dynamic]string, allocator)

	for dependent in DEPENDENT_KEYS {
		for key in set_keys {
			if key == dependent.name && !dependent.in_effect(config) {
				append(&idle, dependent.name)
				break
			}
		}
	}

	return idle[:]
}

// Applies each `key = value` line, appending each key set to `set_keys` when it is given.
config_apply_text :: proc(config: ^Config, text: string, set_keys: ^[dynamic]string = nil) -> Config_Error {
	remaining := text

	for line in strings.split_lines_iterator(&remaining) {
		trimmed := strings.trim_space(line)

		if trimmed == "" || strings.has_prefix(trimmed, "#") {
			continue
		}

		separator := strings.index_byte(trimmed, '=')

		if separator < 0 {
			return {trimmed, .unknown_key}
		}

		key := strings.trim_space(trimmed[:separator])
		value := strings.trim_space(trimmed[separator + 1:])

		if failure := config_set(config, key, value); failure.problem != .none {
			return failure
		}

		if set_keys != nil {
			append(set_keys, key)
		}
	}

	return {}
}

@(private = "file")
config_store_value :: proc(target: rawptr, kind: Config_Value_Kind, value: string) -> bool {
	switch kind {
	case .text:
		(^string)(target)^ = value
		return true

	case .address:
		(^string)(target)^ = value
		return net.parse_address(value) != nil

	case .required_text:
		(^string)(target)^ = value
		return value != ""

	case .port:
		port, ok := config_parse_count(value)
		(^int)(target)^ = port
		return ok && port >= 1 && port <= MAX_PORT

	case .count:
		count, ok := config_parse_count(value)
		(^int)(target)^ = count
		return ok

	case .seconds:
		seconds, ok := strconv.parse_f64(value)
		(^f64)(target)^ = seconds
		return ok && !math.is_nan(seconds) && !math.is_inf(seconds) && seconds > 0

	case .log_level:
		level, ok := config_parse_log_level(value)
		(^Log_Level)(target)^ = level
		return ok

	case .boolean:
		switch value {
		case "true":
			(^bool)(target)^ = true
			return true
		case "false":
			(^bool)(target)^ = false
			return true
		}
		return false

	case .creation_mode:
		switch value {
		case "free":
			(^core.Creation_Mode)(target)^ = .free
			return true
		case "danake":
			(^core.Creation_Mode)(target)^ = .danake
			return true
		}
		return false
	}

	return false
}

@(private = "file")
config_parse_count :: proc(text: string) -> (count: int, ok: bool) {
	if text == "" || len(text) > MAX_COUNT_DIGITS {
		return 0, false
	}

	for digit in text {
		if digit < '0' || digit > '9' {
			return 0, false
		}

		count = count * 10 + int(digit - '0')
	}

	return count, true
}

@(private = "file")
config_parse_log_level :: proc(text: string) -> (level: Log_Level, ok: bool) {
	switch text {
	case "debug":
		return .debug, true
	case "info":
		return .info, true
	case "warn":
		return .warn, true
	case "error":
		return .error, true
	}

	return .info, false
}
