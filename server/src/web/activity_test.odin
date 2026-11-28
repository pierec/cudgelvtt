package web

import "core:fmt"
import "core:log"
import "core:net"
import "core:testing"

import "../core"
import "../logfmt"

// Each line as `<level> <text>`, the level named as the log names it.
Logged_Lines :: struct {
	lines: [dynamic]string,
}

capturing_logger :: proc(logged: ^Logged_Lines) -> log.Logger {
	capture :: proc(data: rawptr, level: log.Level, text: string, _: log.Options, _ := #caller_location) {
		append(&(^Logged_Lines)(data).lines, fmt.tprintf("%s %s", logfmt.level_name(level), text))
	}

	return log.Logger{capture, logged, .Debug, nil}
}

ALICE :: core.Peer{"CLIENTA", "Alice"}

logged_activity :: proc(activity: core.Activity, chamber_id: string, member := core.Peer{}, previous_name := "") -> string {
	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	log_activity(activity, chamber_id, member, previous_name)

	context.logger = runner_logger

	return logged.lines[0] if len(logged.lines) == 1 else fmt.tprintf("%d lines: %v", len(logged.lines), logged.lines)
}

@(test)
a_created_chamber_is_logged_at_info :: proc(t: ^testing.T) {
	testing.expect_value(t, logged_activity(.chamber_created, "ABCDEFGH"), "info event=chamber_created id=ABCDEFGH")
}

@(test)
a_joined_member_is_logged_at_info :: proc(t: ^testing.T) {
	testing.expect_value(t, logged_activity(.member_joined, "ABCDEFGH", ALICE), "info event=member_joined id=ABCDEFGH client_id=CLIENTA name=Alice")
}

@(test)
a_rejected_obol_is_logged_at_warn_with_its_chamber_if_any :: proc(t: ^testing.T) {
	testing.expect_value(t, logged_activity(.obol_rejected, "ABCDEFGH"), "warn event=obol_rejected id=ABCDEFGH")
	testing.expect_value(t, logged_activity(.obol_rejected, ""), "warn event=obol_rejected")
}

@(test)
presence_is_logged_at_info :: proc(t: ^testing.T) {
	testing.expect_value(t, logged_activity(.member_present, "ABCDEFGH", ALICE), "info event=member_present id=ABCDEFGH client_id=CLIENTA name=Alice")
	testing.expect_value(t, logged_activity(.member_absent, "ABCDEFGH", ALICE), "info event=member_absent id=ABCDEFGH client_id=CLIENTA name=Alice")
}

@(test)
a_rename_is_logged_at_info_with_both_names :: proc(t: ^testing.T) {
	renamed := core.Peer{"CLIENTA", "Alicia"}

	testing.expect_value(t, logged_activity(.member_renamed, "ABCDEFGH", renamed, "Alice"), "info event=member_renamed id=ABCDEFGH client_id=CLIENTA name=Alicia old_name=Alice")
	testing.expect_value(t, logged_activity(.member_renamed, "ABCDEFGH", ALICE, "Alice"), "info event=member_renamed id=ABCDEFGH client_id=CLIENTA name=Alice old_name=Alice")
}

@(test)
the_listening_server_is_logged_at_info_with_its_version :: proc(t: ^testing.T) {
	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	log_listening({net.IP4_Loopback, 8080})

	context.logger = runner_logger

	testing.expect_value(t, len(logged.lines), 1)
	testing.expect_value(t, logged.lines[0], fmt.tprintf("info event=server_listening address=127.0.0.1:8080 version=%s", VERSION))
}
