package logfmt

import "core:log"
import "core:os"
import "core:strings"
import "core:testing"
import "core:time"

value_as_written :: proc(value: string) -> string {
	builder := strings.builder_make(context.temp_allocator)
	write_value(&builder, value)

	return strings.to_string(builder)
}

test_moment :: proc() -> time.Time {
	at, _ := time.components_to_time(2026, 11, 15, 23, 48, 27, 42 * 1e6)

	return at
}

line_as_written :: proc(level: log.Level, text: string, scope: Scope, location := #caller_location) -> string {
	line := strings.builder_make(context.temp_allocator)
	write_line(&line, test_moment(), level, text, scope, location)

	return strings.to_string(line)
}

// Runs `logs` with a logger at `lowest` writing into a pipe, and returns what it wrote.
captured_output :: proc(t: ^testing.T, lowest: log.Level, request_id: string, logs: proc()) -> string {
	reader, writer, pipe_err := os.pipe()
	testing.expect_value(t, pipe_err, nil)
	defer os.close(reader)

	sink := Sink{lowest_level = lowest, output = writer}
	background := Scope{sink = &sink}
	request: Scope

	runner_logger := context.logger
	context.logger = with_request(logger(&background), &request, request_id) if request_id != "" else logger(&background)
	logs()
	context.logger = runner_logger
	os.close(writer)

	written, read_err := os.read_entire_file(reader, context.temp_allocator)
	testing.expect_value(t, read_err, nil)

	return string(written)
}

@(test)
plain_values_are_written_bare :: proc(t: ^testing.T) {
	testing.expect_value(t, value_as_written("ABCDEFGH"), "ABCDEFGH")
	testing.expect_value(t, value_as_written("127.0.0.1:8080"), "127.0.0.1:8080")
	testing.expect_value(t, value_as_written("Zoë"), "Zoë")
}

@(test)
values_that_could_break_a_line_are_quoted :: proc(t: ^testing.T) {
	testing.expect_value(t, value_as_written(""), `""`)
	testing.expect_value(t, value_as_written("Lost soul"), `"Lost soul"`)
	testing.expect_value(t, value_as_written(`Al "the bold"`), `"Al \"the bold\""`)
	testing.expect_value(t, value_as_written("a=b"), `"a=b"`)
	testing.expect_value(t, value_as_written(`back\slash`), `"back\\slash"`)
	testing.expect_value(t, value_as_written("a\nevent=forged"), `"a\nevent=forged"`)
	testing.expect_value(t, value_as_written("tab\there\rreturn"), `"tab\there\rreturn"`)
	testing.expect_value(t, value_as_written("bell\a delete\x7f"), `"bell\x07 delete\x7f"`)
	testing.expect_value(t, value_as_written("next\u0085line\u2028sep\u2029"), `"next\u0085line\u2028sep\u2029"`)
	testing.expect_value(t, value_as_written("no break"), "\"no\u00a0break\"")
	testing.expect_value(t, value_as_written("bad\xffbyte"), `"bad\xffbyte"`)
}

@(test)
an_event_line_starts_with_its_timestamp_level_and_event :: proc(t: ^testing.T) {
	body := strings.builder_make(context.temp_allocator)
	write_body(&body, "member_joined", {{"id", "ABCDEFGH"}, {"name", "Lost soul #K7QM"}, {"count", 3}, {"transient", true}})

	line := line_as_written(.Info, strings.to_string(body), Scope{event_body = true})

	testing.expect_value(t, line, "ts=2026-11-15T23:48:27.042Z level=info event=member_joined id=ABCDEFGH name=\"Lost soul #K7QM\" count=3 transient=true\n")
}

@(test)
foreign_text_is_wrapped_as_a_message :: proc(t: ^testing.T) {
	location := #location()
	line := line_as_written(.Warning, "cannot do it\nlevel=error event=forged", Scope{}, location)
	expected := strings.concatenate({`ts=2026-11-15T23:48:27.042Z level=warn event=message msg="cannot do it\nlevel=error event=forged" source=logfmt_test.odin:`, line_number(location.line), "\n"}, context.temp_allocator)

	testing.expect_value(t, line, expected)
}

@(test)
a_request_scope_names_its_request_on_every_line :: proc(t: ^testing.T) {
	event_line := line_as_written(.Info, "event=chamber_created id=ABCDEFGH", Scope{request_id = "proxy-42", event_body = true})
	testing.expect_value(t, event_line, "ts=2026-11-15T23:48:27.042Z level=info event=chamber_created id=ABCDEFGH request_id=proxy-42\n")

	location := #location()
	foreign_line := line_as_written(.Debug, "hello", Scope{request_id = "proxy-42"}, location)
	expected := strings.concatenate({"ts=2026-11-15T23:48:27.042Z level=debug event=message msg=hello source=logfmt_test.odin:", line_number(location.line), " request_id=proxy-42\n"}, context.temp_allocator)
	testing.expect_value(t, foreign_line, expected)
}

@(test)
levels_take_their_configured_names :: proc(t: ^testing.T) {
	testing.expect_value(t, level_name(.Debug), "debug")
	testing.expect_value(t, level_name(.Info), "info")
	testing.expect_value(t, level_name(.Warning), "warn")
	testing.expect_value(t, level_name(.Error), "error")
	testing.expect_value(t, level_name(.Fatal), "error")
}

@(test)
lines_below_the_lowest_level_are_dropped :: proc(t: ^testing.T) {
	written := captured_output(t, .Warning, "", proc() {
		debug("chamber_flushed")
		info("chamber_loaded")
		log.info("foreign info")
		warn("obol_rejected")
		log.warn("foreign warning")
		error("chamber_ops_lost")
	})

	lines := strings.split_lines(strings.trim_suffix(written, "\n"), context.temp_allocator)
	testing.expect_value(t, len(lines), 3)
	testing.expect(t, strings.contains(lines[0], " level=warn event=obol_rejected"), lines[0])
	testing.expect(t, strings.contains(lines[1], ` level=warn event=message msg="foreign warning"`), lines[1])
	testing.expect(t, strings.contains(lines[2], " level=error event=chamber_ops_lost"), lines[2])
}

@(test)
the_sink_filters_a_logger_that_claims_a_lower_level :: proc(t: ^testing.T) {
	written := captured_output(t, .Error, "", proc() {
		context.logger.lowest_level = .Debug
		log.info("foreign info")
		info("chamber_loaded")
	})

	testing.expect_value(t, written, "")
}

@(test)
foreign_and_event_lines_carry_the_request_id :: proc(t: ^testing.T) {
	written := captured_output(t, .Debug, "R2D2R2D2R2D2R2D2", proc() {
		log.infof("loaded %d chambers", 2)
		info("chamber_created", {"id", "ABCDEFGH"})
	})

	lines := strings.split_lines(strings.trim_suffix(written, "\n"), context.temp_allocator)
	testing.expect_value(t, len(lines), 2)
	testing.expect(t, strings.contains(lines[0], ` event=message msg="loaded 2 chambers" source=logfmt_test.odin:`), lines[0])
	testing.expect(t, strings.has_suffix(lines[0], " request_id=R2D2R2D2R2D2R2D2"), lines[0])
	testing.expect(t, strings.has_suffix(lines[1], " level=info event=chamber_created id=ABCDEFGH request_id=R2D2R2D2R2D2R2D2"), lines[1])
}

@(test)
a_logger_that_is_not_ours_gets_the_event_as_text :: proc(t: ^testing.T) {
	Captured :: struct {
		text: string,
	}

	capture :: proc(data: rawptr, _: log.Level, text: string, _: log.Options, _ := #caller_location) {
		(^Captured)(data).text = strings.clone(text, context.temp_allocator)
	}

	captured: Captured
	capturing := log.Logger{capture, &captured, .Debug, nil}

	scope: Scope
	testing.expect_value(t, with_request(capturing, &scope, "proxy-42").data, rawptr(&captured))

	runner_logger := context.logger
	context.logger = capturing
	info("chamber_created", {"id", "ABCDEFGH"})
	context.logger = runner_logger

	testing.expect_value(t, captured.text, "event=chamber_created id=ABCDEFGH")
}

line_number :: proc(line: i32) -> string {
	builder := strings.builder_make(context.temp_allocator)
	strings.write_int(&builder, int(line))

	return strings.to_string(builder)
}

// Takes its scripted results in turn, keeping what each call accepted.
Scripted_Output :: struct {
	results:  []Scripted_Write,
	calls:    int,
	accepted: strings.Builder,
}

Scripted_Write :: struct {
	count:  int,
	result: Write_Result,
}

scripted_write :: proc(output: rawptr, bytes: []byte) -> (count: int, result: Write_Result) {
	scripted := (^Scripted_Output)(output)
	step := scripted.results[scripted.calls] if scripted.calls < len(scripted.results) else Scripted_Write{len(bytes), .written}
	scripted.calls += 1

	count = min(step.count, len(bytes))
	strings.write_bytes(&scripted.accepted, bytes[:count])

	return count, step.result
}

written_through :: proc(line: string, results: []Scripted_Write) -> string {
	output := Scripted_Output{results = results, accepted = strings.builder_make(context.temp_allocator)}
	write_whole_line(transmute([]byte)line, scripted_write, &output)

	return strings.to_string(output.accepted)
}

@(test)
an_interrupted_write_resumes_where_it_stopped :: proc(t: ^testing.T) {
	testing.expect_value(t, written_through("event=a id=B\n", {{4, .interrupted}, {0, .interrupted}}), "event=a id=B\n")
}

@(test)
a_line_cut_short_by_a_failure_still_ends :: proc(t: ^testing.T) {
	testing.expect_value(t, written_through("event=a id=B\n", {{4, .failed}}), "even\n")
	testing.expect_value(t, written_through("event=a id=B\n", {{4, .interrupted}, {3, .failed}}), "event=a\n")
}

@(test)
a_line_that_failed_whole_is_not_started :: proc(t: ^testing.T) {
	testing.expect_value(t, written_through("event=a id=B\n", {{0, .failed}}), "")
}
