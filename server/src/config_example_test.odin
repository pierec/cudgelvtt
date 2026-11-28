package main

import "core:strings"
import "core:testing"

EXAMPLE_CONFIG :: #load("../../doc/cudgelvtt.conf.example", string)

@(test)
example_config_sets_the_defaults :: proc(t: ^testing.T) {
	config := config_default()
	failure := config_apply_text(&config, EXAMPLE_CONFIG)

	testing.expectf(t, failure.problem == .none, "the example config refuses %s: %v", failure.key, failure.problem)
	testing.expect(t, config == config_default(), "the example config sets a value other than its key's default")
	testing.expect_value(t, config_check(config).problem, Config_Problem.none)
}

@(test)
example_config_names_every_key_once :: proc(t: ^testing.T) {
	set_keys := make([dynamic]string, context.temp_allocator)
	config := config_default()
	failure := config_apply_text(&config, uncomment_example_keys(EXAMPLE_CONFIG), &set_keys)

	testing.expectf(t, failure.problem == .none, "the example config, uncommented, refuses %s: %v", failure.key, failure.problem)
	testing.expect_value(t, config_check(config).problem, Config_Problem.none)

	for entry in CONFIG_KEYS {
		count := 0

		for key in set_keys {
			if key == entry.name {
				count += 1
			}
		}

		testing.expectf(t, count == 1, "the example config names %s %d times", entry.name, count)
	}
}

// The example's text with each commented-out `key = value` line made live, leaving prose comments alone.
@(private = "file")
uncomment_example_keys :: proc(text: string) -> string {
	builder := strings.builder_make(context.temp_allocator)
	remaining := text

	for line in strings.split_lines_iterator(&remaining) {
		live := line
		trimmed := strings.trim_space(line)

		if strings.has_prefix(trimmed, "#") {
			body := strings.trim_space(trimmed[1:])
			separator := strings.index_byte(body, '=')

			if separator > 0 && looks_like_key(strings.trim_space(body[:separator])) {
				live = body
			}
		}

		strings.write_string(&builder, live)
		strings.write_byte(&builder, '\n')
	}

	return strings.to_string(builder)
}

@(private = "file")
looks_like_key :: proc(text: string) -> bool {
	if text == "" {
		return false
	}

	for character in text {
		switch character {
		case 'a' ..= 'z', '0' ..= '9', '.', '_':
		case:
			return false
		}
	}

	return true
}
