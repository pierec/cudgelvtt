// Package logfmt is the server's log: a standard `core:log` logger whose lines are logfmt,
// `ts=… level=… event=… key=value …`, written to one sink ([CONF-4], [CONF-4d]). Every thread
// carries the logger in `context.logger`, so code that knows nothing of this package, calling
// `log.infof` and the like, still writes well-formed lines: its text becomes the `msg` of an
// `event=message` line. Our own events are built by `event` and go through the same logger, so
// the level filter ([CONF-4c]) and the write live in one place. A logger may carry the id of the
// request being handled, which every line it writes then names ([CONF-4e]).
package logfmt

import "base:runtime"
import "core:fmt"
import "core:log"
import "core:os"
import "core:path/filepath"
import "core:strings"
import "core:sync"
import "core:time"
import "core:unicode"
import "core:unicode/utf8"

FOREIGN_EVENT :: "message"

@(private = "file")
HEX_DIGITS :: "0123456789abcdef"

// Where every line of the process goes. Lines below `lowest_level` are dropped, and each line is
// written whole under the lock, so lines from different threads never interleave.
Sink :: struct {
	lowest_level: log.Level,
	output:       ^os.File,
	mutex:        sync.Mutex,
}

// A logger's data: its sink and the request it logs for, if any. `event_body` is set only on the
// copy `event` hands the logger, telling its text apart from foreign text.
Scope :: struct {
	sink:       ^Sink,
	request_id: string,
	event_body: bool,
}

Field :: struct {
	key:   string,
	value: any,
}

// A logger writing through `scope`, which must outlive every copy of the logger.
logger :: proc(scope: ^Scope) -> log.Logger {
	return log.Logger{procedure = write_entry, data = scope, lowest_level = scope.sink.lowest_level}
}

// The logger to use while a request is handled: `logger`, naming `request_id` on every line.
// `scope` holds that and must outlive the request. A logger that is not ours is kept as it is.
with_request :: proc(logger: log.Logger, scope: ^Scope, request_id: string) -> log.Logger {
	if logger.procedure != write_entry || logger.data == nil {
		return logger
	}

	scope^ = (^Scope)(logger.data)^
	scope.request_id = request_id

	scoped := logger
	scoped.data = scope

	return scoped
}

debug :: proc(event_name: string, fields: ..Field, location := #caller_location) {
	event(.Debug, event_name, ..fields, location = location)
}

info :: proc(event_name: string, fields: ..Field, location := #caller_location) {
	event(.Info, event_name, ..fields, location = location)
}

warn :: proc(event_name: string, fields: ..Field, location := #caller_location) {
	event(.Warning, event_name, ..fields, location = location)
}

error :: proc(event_name: string, fields: ..Field, location := #caller_location) {
	event(.Error, event_name, ..fields, location = location)
}

// Logs `event_name` with `fields` through `context.logger`. Any other logger gets the body as text.
event :: proc(level: log.Level, event_name: string, fields: ..Field, location := #caller_location) {
	logger := context.logger
	if logger.procedure == nil || level < logger.lowest_level {
		return
	}

	body := strings.builder_make(runtime.heap_allocator())
	defer strings.builder_destroy(&body)
	write_body(&body, event_name, fields)

	if logger.procedure != write_entry || logger.data == nil {
		logger.procedure(logger.data, level, strings.to_string(body), logger.options, location)
		return
	}

	entry := (^Scope)(logger.data)^
	entry.event_body = true
	logger.procedure(&entry, level, strings.to_string(body), logger.options, location)
}

write_body :: proc(builder: ^strings.Builder, event_name: string, fields: []Field) {
	write_field(builder, "event", event_name)

	for field in fields {
		strings.write_byte(builder, ' ')
		write_field(builder, field.key, field.value)
	}
}

write_field :: proc(builder: ^strings.Builder, key: string, value: any) {
	strings.write_string(builder, key)
	strings.write_byte(builder, '=')

	if text, is_text := value.(string); is_text {
		write_value(builder, text)
		return
	}

	formatted := strings.builder_make(runtime.heap_allocator())
	defer strings.builder_destroy(&formatted)
	fmt.sbprint(&formatted, value)
	write_value(builder, strings.to_string(formatted))
}

// The whole line, newline included: our event's body as it is, foreign text wrapped as the `msg`
// of an `event=message` line with the place that logged it.
write_line :: proc(builder: ^strings.Builder, at: time.Time, level: log.Level, text: string, scope: Scope, location: runtime.Source_Code_Location) {
	strings.write_string(builder, "ts=")
	write_timestamp(builder, at)
	strings.write_string(builder, " level=")
	strings.write_string(builder, level_name(level))
	strings.write_byte(builder, ' ')

	if scope.event_body {
		strings.write_string(builder, text)
	} else {
		write_field(builder, "event", FOREIGN_EVENT)
		strings.write_byte(builder, ' ')
		write_field(builder, "msg", text)
		source: [256]byte
		strings.write_byte(builder, ' ')
		write_field(builder, "source", fmt.bprintf(source[:], "%s:%d", filepath.base(location.file_path), location.line))
	}

	if scope.request_id != "" {
		strings.write_byte(builder, ' ')
		write_field(builder, "request_id", scope.request_id)
	}

	strings.write_byte(builder, '\n')
}

// RFC 3339 in UTC with milliseconds: `2026-11-15T23:48:27.042Z`.
write_timestamp :: proc(builder: ^strings.Builder, at: time.Time) {
	year, month, day := time.date(at)
	hour, minute, second := time.clock_from_time(at)
	millisecond := (time.to_unix_nanoseconds(at) %% 1e9) / 1e6

	fmt.sbprintf(builder, "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", year, int(month), day, hour, minute, second, millisecond)
}

level_name :: proc(level: log.Level) -> string {
	switch level {
	case .Debug:
		return "debug"

	case .Info:
		return "info"

	case .Warning:
		return "warn"

	case .Error, .Fatal:
		return "error"
	}

	return "error"
}

// A value is written bare unless it is empty or holds whitespace, a quote, an equals sign, a
// backslash, a control character, a line or paragraph separator, or a byte that is not UTF-8;
// then it is quoted, with every character that could end the line escaped ([CONF-4b]).
write_value :: proc(builder: ^strings.Builder, value: string) {
	if !needs_quotes(value) {
		strings.write_string(builder, value)
		return
	}

	strings.write_byte(builder, '"')

	for rest := value; len(rest) > 0; {
		character, width := utf8.decode_rune_in_string(rest)

		if character == utf8.RUNE_ERROR && width <= 1 {
			write_hex_escape(builder, 'x', u32(rest[0]), 2)
		} else {
			write_escaped(builder, character)
		}

		rest = rest[max(width, 1):]
	}

	strings.write_byte(builder, '"')
}

@(private = "file")
needs_quotes :: proc(value: string) -> bool {
	if value == "" {
		return true
	}

	for rest := value; len(rest) > 0; {
		character, width := utf8.decode_rune_in_string(rest)

		switch {
		case character == utf8.RUNE_ERROR && width <= 1, character == '"', character == '=', character == '\\':
			return true

		case unicode.is_space(character), is_line_breaking(character):
			return true
		}

		rest = rest[max(width, 1):]
	}

	return false
}

@(private = "file")
write_escaped :: proc(builder: ^strings.Builder, character: rune) {
	switch character {
	case '\\':
		strings.write_string(builder, `\\`)

	case '"':
		strings.write_string(builder, `\"`)

	case '\n':
		strings.write_string(builder, `\n`)

	case '\r':
		strings.write_string(builder, `\r`)

	case '\t':
		strings.write_string(builder, `\t`)

	case:
		if character < 0x80 && is_line_breaking(character) {
			write_hex_escape(builder, 'x', u32(character), 2)
		} else if is_line_breaking(character) {
			write_hex_escape(builder, 'u', u32(character), 4)
		} else {
			strings.write_rune(builder, character)
		}
	}
}

// Control characters, and the separators some readers take for a line end.
@(private = "file")
is_line_breaking :: proc(character: rune) -> bool {
	return unicode.is_control(character) || character == 0x2028 || character == 0x2029
}

@(private = "file")
write_hex_escape :: proc(builder: ^strings.Builder, prefix: byte, value: u32, digits: uint) {
	strings.write_byte(builder, '\\')
	strings.write_byte(builder, prefix)

	hex := HEX_DIGITS
	for shift := (digits - 1) * 4;; shift -= 4 {
		strings.write_byte(builder, hex[(value >> shift) & 0xf])
		if shift == 0 {
			break
		}
	}
}

// The logger's procedure, whoever calls it: the sink's level decides, whatever the logger says.
@(private)
write_entry :: proc(data: rawptr, level: log.Level, text: string, _: log.Options, location := #caller_location) {
	scope := (^Scope)(data)
	sink := scope.sink
	if level < sink.lowest_level {
		return
	}

	line := strings.builder_make(runtime.heap_allocator())
	defer strings.builder_destroy(&line)
	write_line(&line, time.now(), level, text, scope^, location)

	sync.lock(&sink.mutex)
	defer sync.unlock(&sink.mutex)

	write_whole_line(line.buf[:], write_to_file, sink.output)
}

Write_Result :: enum {
	written,
	interrupted,
	failed,
}

Output_Write :: #type proc(output: rawptr, bytes: []byte) -> (count: int, result: Write_Result)

// Writes the line, resuming after an interrupted write. A line cut short by a failure gets a
// newline of its own, so the next line never runs on from its fragment.
@(private)
write_whole_line :: proc(line: []byte, write: Output_Write, output: rawptr) {
	for rest := line; len(rest) > 0; {
		count, result := write(output, rest)
		rest = rest[count:]

		if result == .failed || (result == .written && count <= 0) {
			if len(rest) < len(line) {
				write(output, {'\n'})
			}

			return
		}
	}
}

@(private = "file")
write_to_file :: proc(output: rawptr, bytes: []byte) -> (count: int, result: Write_Result) {
	err: os.Error
	count, err = os.write((^os.File)(output), bytes)
	if err == nil {
		return count, .written
	}

	if failure, is_platform := err.(os.Platform_Error); is_platform && failure == .EINTR {
		return count, .interrupted
	}

	return count, .failed
}
