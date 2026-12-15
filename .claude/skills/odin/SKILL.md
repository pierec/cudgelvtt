---
name: odin
description: What to know before writing or changing cudgelvtt's Odin server code - the stdlib API of this compiler version, who owns memory, the files a new object kind or prop touches, the web parsing helpers, unit-test fixtures, and the compiler errors agents keep meeting. Use before editing any .odin file under server/.
---

# Writing Odin in cudgelvtt

This is not an Odin tutorial. It records what agents keep looking up in `/usr/lib/odin` or working out again, and what the compiler will not catch for you. Read the code around your change as well: it is the authority on style.

## Toolchain

- The compiler is `odin version dev-2026-10`. Its stdlib is in `$(odin root)`, normally `/usr/lib/odin`. Look up a signature there rather than guessing it from memory of older releases.
- Run `make check` for a type check, `make test` for every package's unit tests, and `make check-arch` for the package dependency rule and the thread-context check. `make vet` runs `odin check -vet`. There is no `odin vet` subcommand.
- To run one package's tests, or one test, from `server/`: `odin test src/core -out:../out/test-core -define:CUDGEL_VERSION=dev -ignore-unused-defineables -define:ODIN_TEST_NAMES=core.<test_name>`. Leaving out `-define:CUDGEL_VERSION` breaks the build.
- When a build fails, fix the first error and rebuild. `invalid type`, `has not got a determined type yet` and most `Cannot assign value … of type 'invalid type'` lines are consequences of an earlier error.

## Stdlib facts for this version

- **`core:os` is the new API.** Errors are `os.Error`, a union of `General_Error` (`Exist`, `Not_Exist`, …, with no `Permission`) and `Platform_Error`, which is the errno. Names that exist: `open`, `file_size(f)`, `stat(path, allocator)`, `exists`, `is_directory`, `make_directory`, `make_directory_all`, `make_directory_temp`, `remove_all`, `read_entire_file_from_path(path, allocator)`, `write_entire_file`, `read_all_directory_by_path(path, allocator)`. Names that do not exist: `file_size_from_path`, and `read_entire_file(path)` without an allocator.
- **`core:encoding/json` parses every number as `json.Float`** unless the parser has `parse_integers`. `web/json_body.odin` doesn't set it, so `required_integer` in `web/ops.odin` accepts an integral float.
- **`omitempty`** omits an empty string, a nil pointer, an empty slice or dynamic array, and a nil union. A `Maybe(T)` is a union, so `Maybe(T)` with `omitempty` means "written only when set". It never omits a zero number, a `false` or an enum, so use `Maybe(bool)` for a field that is absent when unset (see `store/object_stored.odin`).
- **Importing `json_number` or `json_text` installs a marshaller for the whole process.** `json_number` writes every `f64` as JavaScript would, and `json_text` makes long strings fast. `web/sse.odin` and `store/writer.odin` import both with `import _`. Don't write your own float formatting for the wire or the store.
- **Crypto:** `crypto/hmac` (`sum`, `init`, `update`, `final`), `crypto/sha2`, `crypto/hash` (`hash.Algorithm`), and in `core:crypto`, `compare_constant_time` and `rand_bytes`. See `web/session.odin` for the cookie code that already uses them.
- **`core:thread` with `init_context`:** the thread runs with that context, and its temp allocator is not freed when the thread ends. See the next section.

## Memory: who owns what

- **Long-lived chamber state** (`Chamber`, its objects, subscribers, recent ops) lives in `chambers.allocator`. Anything stored into it is cloned in first: `strings.clone(s, chambers.allocator)`, `clone_object`, `clone_patch`. Anything removed from it is freed with the same allocator: `free_object`, or `delete(s, chambers.allocator)`.
- **Per request:** `httpd` calls `free_all(context.temp_allocator)` before each request on a connection's thread. Request-scoped parsing and responses use `context.temp_allocator`, and nothing allocated there may be kept past the request.
- **Threads:** every `thread.create*` or `thread.run*` in product code passes `init_context` (ADR 0039, checked by `tools/thread_context_check.py`). Such a thread must destroy its own temp allocator before it ends, as `release_thread_temp_allocator` does in `httpd/httpd.odin` and `store/writer.odin`. A long-running loop calls `free_all(context.temp_allocator)` once per iteration.
- **Code that runs on someone else's thread uses an explicit allocator.** The core calls the event renderer that `web.serve` installs (`render_chamber_event` in `web/sse.odin`) and each sink's `deliver_chamber_event` on the submitting thread with the chamber held, so the SSE code renders with `runtime.heap_allocator()` and `defer delete(…, runtime.heap_allocator())`. A temp allocation made in a callback lands in a temp allocator that whoever called it may never free. This has already leaked memory once.
- **A snapshot** is copied under the chamber lock into a caller-owned `virtual.Arena`, then rendered and destroyed outside the lock (ADR 0021).
- **`delete(x)` frees with `context.allocator`.** A dynamic array or map made with another allocator must be deleted with it. In tests, allocate scratch collections from `context.temp_allocator` and don't delete them. Otherwise the tracking allocator reports a leak.

## Adding an object kind, prop or field

A feature that adds an object kind or prop touches the same set of files each time. The compiler finds every `switch` over the `Props` union when you add a variant (`Unhandled switch case`). It finds nothing when you add a string or slice **field** to an existing variant. Go through the whole list:

1. `core/object.odin`: the props struct and the `Props` union, the patch, `clone_props`/`free_props` (every string and slice field), and validation of the field's range.
2. `core/op.odin`: validation and applying the add, the update and the patch.
3. `core/quota.odin`: `object_bytes`, so the byte estimate that the state quota and eviction read counts the new strings and slices. A new field that names another object also goes into the indexes in `core/object_store.odin`.
4. `store/object_stored.odin`: the stored form. Use `Maybe(T)` with `omitempty` for a field that old rows lack, and give it a default when loading.
5. `web/ops.odin`: parsing, with `has_only`/`has_names` and the `required_*`/`optional_*` helpers (see below).
6. `web/op_wire.odin`: the wire form sent over SSE.
7. Tests: `core/op_test.odin`, `store/store_test.odin` (stored and loaded back), `web/ops_test.odin`, and `store/props_stored_number_test.odin` or `web/op_wire_number_test.odin` for a new number.

A change to the stored shape may need an ADR and a `MODEL_VERSION` bump in `store/chamber_db.odin`. Check before you change it.

## Web handlers

- A JSON body: `fields, read := read_json_object(request, response, JSON_BODY_LIMIT)` (ops use `quotas.op_payload_bytes`), then `if !read { return }`. It has already answered.
- Fields: `has_only(fields, allowed)`, `has_names(fields, required, optional)`, and `required_string`, `optional_string`, `required_bool`, `required_number`, `optional_number`, `required_integer`, `optional_integer`, `required_enum(core.Some_Enum, fields, "name", &ok)` in `web/ops.odin`. They chain through one `ok: ^bool`. Most are `@(private = "file")`. If you need one in another file, drop the attribute; don't write a copy.
- Replies: `respond_json`, `respond_error(response, "code", .Status)`, `respond_html` and `respond_failure` in `web/web.odin`.
- Logging goes through `logfmt` (`logfmt.info("event_name", {"key", value})`) on the standard logger (ADR 0039). The core logs nothing directly. It reports through its `Activity_Report` and `Residency_Report` callbacks.

## Unit tests

- Use **named fields** in struct literals: `Line_Props{weight = .fine, …}`, not `{.fine, …}`. Positional literals break as soon as a field is added, and that has happened in six sessions.
- Core fixtures: `Storage_Double` and `test_chambers` (`core/chamber_test.odin`), `joined_chamber`, `op_chamber`, `add_op`, `test_note` (`core/op_test.odin`), `test_room` (`core/batch_test.odin`), `test_line`, and `Sink_Log` for events delivered to a subscriber.
- Store fixtures: `scratch_store` (then `defer os.remove_all(root)`), `created_chamber_db`, `loaded_chamber` in `store/store_test.odin`.
- Log assertions: `capturing_logger(&logged)` with `Logged_Lines` (in `store/store_test.odin` and `web/activity_test.odin`). Set `context.logger` for the test and restore it afterwards.
- Unit tests are an inner loop for pure logic, not coverage (`spec/vtt-testing.md`).

## Compiler errors and their fixes

| Error | Fix |
|---|---|
| `Cannot index a constant 'X' with a variable index` | Copy it into a local first: `hex := HEX_DIGITS`, then `hex[i]`. |
| `Cannot assign to 'x' which is a procedure parameter` | Parameters are immutable. Shadow: `x := x`. |
| `Cannot cast '"…"' as 'u8'` from `[]byte("…")` | `transmute([]byte)s`. |
| `Compound literals of dynamic types are disabled by default` | Don't build maps or dynamic arrays from literals. Use a struct with `json` tags, or `make` and append. |
| `It is unsafe to return a compound literal of a slice` | Allocate the slice (`make`, or `slice.clone`) or return a fixed array. |
| `Direct shadowing of the named return value` | Assign to the named result with `=`, or rename the local. |
| `'f' requires that its results must be handled` | Handle the result, or `_ = f(…)` when ignoring it is right. |
| `Unhandled switch case: X` | Handle the new variant. Use `#partial switch` only when leaving cases out is deliberate. |
| `is not a compile-time known constant` with `#load` | `#load` needs a literal path relative to the file. It cannot go through a procedure. |

Go-style syntax is wrong in Odin: `map{"k": v}`, `var x`, and assignments at file scope. Declarations are `x := …` and `X :: …`, and procedures are `name :: proc(…) {}`.
