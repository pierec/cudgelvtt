package web

import "core:testing"

import "../core"

logged_residency :: proc(change: core.Residency_Change, chamber_id: string) -> []string {
	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	log_residency(change, chamber_id)

	context.logger = runner_logger

	return logged.lines[:]
}

@(test)
residency_changes_are_logged_at_info :: proc(t: ^testing.T) {
	Expected :: struct {
		change: core.Residency_Change,
		line:   string,
	}

	expected := []Expected {
		{.loaded, "info event=chamber_loaded id=ABCDEFGH"},
		{.unloaded, "info event=chamber_unloaded id=ABCDEFGH"},
		{.evicted, "info event=chamber_evicted id=ABCDEFGH"},
	}

	for entry in expected {
		lines := logged_residency(entry.change, "ABCDEFGH")

		testing.expect_value(t, len(lines), 1)
		if len(lines) == 1 {
			testing.expect_value(t, lines[0], entry.line)
		}
	}
}
