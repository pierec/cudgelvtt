package main

import "core:testing"
import "core:time"

import "core"

@(test)
defaults_match_the_key_table :: proc(t: ^testing.T) {
	config := config_default()

	testing.expect_value(t, config.listen_port, 8080)
	testing.expect_value(t, config.data_dir, "./data")
	testing.expect_value(t, config.quotas.chambers, 1000)
	testing.expect_value(t, config.quotas.chamber_state_bytes, 16777216)
	testing.expect_value(t, config.quotas.revert_bytes, 33554432)
	testing.expect_value(t, config.op_log_retain_bytes, 67108864)
	testing.expect_value(t, config.flush_interval_seconds, 0.1)
	testing.expect_value(t, config.read_timeout_seconds, 15)
	testing.expect_value(t, config.head_timeout_seconds, 10)
	testing.expect_value(t, config.body_timeout_seconds, 120)
	testing.expect_value(t, config.response_timeout_seconds, 120)
	testing.expect_value(t, config.log_level, Log_Level.info)
	testing.expect_value(t, config.metrics_enable, false)
	testing.expect_value(t, config.metrics_host, "127.0.0.1")
	testing.expect_value(t, config.metrics_port, 9464)
	testing.expect_value(t, config.creation_mode, core.Creation_Mode.free)
	testing.expect_value(t, config.creation_danake, "")
	testing.expect_value(t, config_check(config).problem, Config_Problem.none)
}

@(test)
metrics_enable_takes_true_or_false_alone :: proc(t: ^testing.T) {
	config := config_default()

	testing.expect_value(t, config_set(&config, "metrics.enable", "true").problem, Config_Problem.none)
	testing.expect_value(t, config.metrics_enable, true)
	testing.expect_value(t, config_set(&config, "metrics.enable", "false").problem, Config_Problem.none)
	testing.expect_value(t, config.metrics_enable, false)

	for refused in ([]string{"", "1", "yes", "TRUE", "on"}) {
		testing.expect_value(t, config_set(&config, "metrics.enable", refused).problem, Config_Problem.invalid_value)
	}
}

@(test)
every_key_is_settable :: proc(t: ^testing.T) {
	for entry in CONFIG_KEYS {
		value := "2"

		#partial switch entry.kind {
		case .log_level:
			value = "debug"

		case .boolean:
			value = "true"

		case .creation_mode:
			value = "danake"

		case .address:
			value = "127.0.0.1"
		}

		config := config_default()
		failure := config_set(&config, entry.name, value)
		testing.expectf(t, failure.problem == .none, "%s rejected %s", entry.name, value)
	}
}

@(test)
nested_keys_reach_their_fields :: proc(t: ^testing.T) {
	config := config_default()

	testing.expect_value(t, config_set(&config, "quotas.chambers", "7").problem, Config_Problem.none)
	testing.expect_value(t, config.quotas.chambers, 7)
	testing.expect_value(t, config.quotas.objects_per_chamber, 10000)
}

@(test)
text_ignores_comments_and_blank_lines :: proc(t: ^testing.T) {
	config := config_default()
	text := "# comment\n\n  listen.port=9000\ndata_dir =  ./elsewhere  \nlog_level = warn\n"

	testing.expect_value(t, config_apply_text(&config, text).problem, Config_Problem.none)
	testing.expect_value(t, config.listen_port, 9000)
	testing.expect_value(t, config.data_dir, "./elsewhere")
	testing.expect_value(t, config.log_level, Log_Level.warn)
}

@(test)
text_reports_the_key_at_fault :: proc(t: ^testing.T) {
	config := config_default()

	unknown := config_apply_text(&config, "listen.prot = 9000")
	testing.expect_value(t, unknown.key, "listen.prot")
	testing.expect_value(t, unknown.problem, Config_Problem.unknown_key)

	invalid := config_apply_text(&config, "listen.port = many")
	testing.expect_value(t, invalid.key, "listen.port")
	testing.expect_value(t, invalid.problem, Config_Problem.invalid_value)

	malformed := config_apply_text(&config, "just words")
	testing.expect_value(t, malformed.key, "just words")
	testing.expect_value(t, malformed.problem, Config_Problem.unknown_key)
}

@(test)
invalid_values_are_rejected :: proc(t: ^testing.T) {
	Case :: struct {
		key, value: string,
	}

	cases := []Case {
		{"listen.port", "0"},
		{"listen.port", "65536"},
		{"listen.port", "80x"},
		{"quotas.chambers", "-1"},
		{"quotas.chambers", "1.5"},
		{"quotas.chambers", "99999999999999999999"},
		{"quotas.chambers", ""},
		{"idle_unload_seconds", "0"},
		{"idle_unload_seconds", "-2"},
		{"idle_unload_seconds", "inf"},
		{"idle_unload_seconds", "nan"},
		{"idle_unload_seconds", "soon"},
		{"log_level", "chatty"},
		{"data_dir", ""},
	}

	for entry in cases {
		config := config_default()
		failure := config_set(&config, entry.key, entry.value)
		testing.expectf(t, failure.problem == .invalid_value, "%s = %q was accepted", entry.key, entry.value)
	}
}

@(test)
fractional_seconds_are_allowed :: proc(t: ^testing.T) {
	config := config_default()

	testing.expect_value(t, config_set(&config, "keepalive_seconds", "0.5").problem, Config_Problem.none)
	testing.expect_value(t, config.keepalive_seconds, 0.5)
}

@(test)
connection_limits_take_fractions_of_a_second :: proc(t: ^testing.T) {
	config := config_default()

	for key in ([]string{"read_timeout_seconds", "head_timeout_seconds", "body_timeout_seconds", "response_timeout_seconds"}) {
		refused := config_default()
		testing.expectf(t, config_set(&refused, key, "0").problem == .invalid_value, "%s accepted 0", key)
		testing.expectf(t, config_set(&config, key, "0.25").problem == .none, "%s refused 0.25", key)
	}

	limits := connection_limits(config)
	testing.expect_value(t, limits.read, 250 * time.Millisecond)
	testing.expect_value(t, limits.head, 250 * time.Millisecond)
	testing.expect_value(t, limits.body, 250 * time.Millisecond)
	testing.expect_value(t, limits.response, 250 * time.Millisecond)
}

@(test)
env_names_are_uppercased_and_underscored :: proc(t: ^testing.T) {
	testing.expect_value(t, config_env_name("quotas.chambers", context.temp_allocator), "VTT_QUOTAS_CHAMBERS")
	testing.expect_value(t, config_env_name("data_dir", context.temp_allocator), "VTT_DATA_DIR")
}

@(test)
creation_mode_takes_free_or_danake_alone :: proc(t: ^testing.T) {
	config := config_default()

	testing.expect_value(t, config_set(&config, "creation.mode", "danake").problem, Config_Problem.none)
	testing.expect_value(t, config.creation_mode, core.Creation_Mode.danake)
	testing.expect_value(t, config_set(&config, "creation.mode", "free").problem, Config_Problem.none)
	testing.expect_value(t, config.creation_mode, core.Creation_Mode.free)

	for refused in ([]string{"", "invite", "DANAKE", "email"}) {
		testing.expect_value(t, config_set(&config, "creation.mode", refused).problem, Config_Problem.invalid_value)
	}
}

@(test)
the_operators_danake_is_checked_in_every_mode :: proc(t: ^testing.T) {
	config := config_default()

	config_set(&config, "creation.danake", "AB-CD EF-G")
	testing.expect_value(t, config_check(config).key, "creation.danake")

	config_set(&config, "creation.danake", "AB-CD EF-GH")
	testing.expect_value(t, config_check(config).problem, Config_Problem.none)

	config_set(&config, "creation.mode", "danake")
	testing.expect_value(t, config_check(config).problem, Config_Problem.none)

	config_set(&config, "creation.danake", "")
	failure := config_check(config)
	testing.expect_value(t, failure.key, "creation.danake")
	testing.expect_value(t, failure.problem, Config_Problem.invalid_value)
}

@(test)
dependent_keys_set_out_of_effect_are_named :: proc(t: ^testing.T) {
	config := config_default()
	set_keys := make([dynamic]string, context.temp_allocator)
	text := "metrics.port = 9500\nmetrics.host = 127.0.0.2\ncreation.danake = BONE-COIN-7\nlisten.port = 9000"

	testing.expect_value(t, config_apply_text(&config, text, &set_keys).problem, Config_Problem.none)
	testing.expect_value(t, len(set_keys), 4)

	idle := config_keys_without_effect(config, set_keys[:], context.temp_allocator)
	testing.expect_value(t, len(idle), 3)
	testing.expect_value(t, idle[0], "metrics.host")
	testing.expect_value(t, idle[1], "metrics.port")
	testing.expect_value(t, idle[2], "creation.danake")

	config_set(&config, "metrics.enable", "true")
	config_set(&config, "creation.mode", "danake")
	testing.expect_value(t, len(config_keys_without_effect(config, set_keys[:], context.temp_allocator)), 0)
}

@(test)
the_withdrawn_op_log_retain_is_checked_but_never_in_effect :: proc(t: ^testing.T) {
	config := config_default()
	set_keys := make([dynamic]string, context.temp_allocator)

	testing.expect_value(t, config_apply_text(&config, "op_log_retain = 5", &set_keys).problem, Config_Problem.none)
	testing.expect_value(t, config.op_log_retain_bytes, 67108864)

	idle := config_keys_without_effect(config, set_keys[:], context.temp_allocator)
	testing.expect_value(t, len(idle), 1)
	testing.expect_value(t, idle[0], "op_log_retain")

	for refused in ([]string{"", "-1", "five", "1e3"}) {
		failure := config_set(&config, "op_log_retain", refused)
		testing.expectf(t, failure.problem == .invalid_value && failure.key == "op_log_retain", "op_log_retain = %q was accepted", refused)
	}
}

@(test)
dependent_keys_left_unset_are_not_named :: proc(t: ^testing.T) {
	idle := config_keys_without_effect(config_default(), {"listen.port", "log_level"}, context.temp_allocator)

	testing.expect_value(t, len(idle), 0)
}

@(test)
hosts_must_be_addresses_whether_or_not_in_effect :: proc(t: ^testing.T) {
	config := config_default()

	testing.expect_value(t, config_set(&config, "metrics.enable", "false").problem, Config_Problem.none)

	for key in ([]string{"metrics.host", "listen.host"}) {
		for refused in ([]string{"", "not-an-address", "300.1.1.1"}) {
			failure := config_set(&config, key, refused)
			testing.expectf(t, failure.problem == .invalid_value && failure.key == key, "%s = %q was accepted", key, refused)
		}

		testing.expect_value(t, config_set(&config, key, "::1").problem, Config_Problem.none)
		testing.expect_value(t, config_set(&config, key, "10.0.0.2").problem, Config_Problem.none)
	}
}

@(test)
the_source_url_defaults_and_is_checked_in_every_case :: proc(t: ^testing.T) {
	config := config_default()
	testing.expect_value(t, config.landing_source_url, "https://github.com/pierec/cudgelvtt")

	config_set(&config, "landing.source_url", "")
	testing.expect_value(t, config_check(config).problem, Config_Problem.none)

	config_set(&config, "landing.source_url", "github.com/pierec")
	failure := config_check(config)
	testing.expect_value(t, failure.key, "landing.source_url")
	testing.expect_value(t, failure.problem, Config_Problem.invalid_value)
}
