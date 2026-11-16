package main

import "core:testing"

@(test)
defaults_match_the_key_table :: proc(t: ^testing.T) {
	config := config_default()

	testing.expect_value(t, config.listen_port, 8080)
	testing.expect_value(t, config.data_dir, "./data")
	testing.expect_value(t, config.quotas.chambers, 1000)
	testing.expect_value(t, config.flush_interval_seconds, 0.1)
	testing.expect_value(t, config.log_level, Log_Level.info)
	testing.expect_value(t, config.metrics_enable, false)
	testing.expect_value(t, config.metrics_host, "127.0.0.1")
	testing.expect_value(t, config.metrics_port, 9464)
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
env_names_are_uppercased_and_underscored :: proc(t: ^testing.T) {
	testing.expect_value(t, config_env_name("quotas.chambers", context.temp_allocator), "VTT_QUOTAS_CHAMBERS")
	testing.expect_value(t, config_env_name("data_dir", context.temp_allocator), "VTT_DATA_DIR")
}
