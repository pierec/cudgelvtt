# 0039. One standard logger on every thread

- **Status:** Proposed
- **Date:** 2026-11-16

## Context

Spec v0.41 makes the server log in logfmt, filtered by `log_level`, to standard error ([CONF-4] to [CONF-4d]). It also ties every line written during a request to that request's id ([CONF-4e] to [CONF-4g], ADR 0040). Until now the server printed ad hoc lines to stdout and stderr with `fmt`. Every thread ran with the runtime's default context, whose logger drops everything. Any `core:log` call, whether from our own packages or from a future Odin dependency, would have been silent, and any text that did reach a logger would not have been logfmt. A first attempt built a separate logging API that only our own code could use, and was rejected for that reason.

## Decision

- **One sink, the standard logger.** Package `logfmt` provides a `core:log` `Logger` whose procedure writes logfmt lines to one `Sink`: standard error, a lowest level, and a mutex. Each line is built whole, then written under the lock in one write call (retried only on a partial write), so lines never interleave. The sink's level decides what is written. The logger's `lowest_level` mirrors it only so that `core:log` can skip formatting early, and a caller that invokes the procedure directly is still filtered. Nothing is written to stdout.
- **Installed everywhere.** `main` builds the sink and sets `context.logger` before reading the config. The level starts at error, so only startup errors are written, and the logger is set again once `log_level` is known. All of this happens before any thread starts. Every thread start passes `init_context = context`: the `httpd` accept loop, each connection thread, the store writer and the residency sweeper. A connection thread then frees its own temp allocator when it ends, since the runtime only does that for threads started without an init context. The writer does the same.
- **Our events ride the same logger.** `logfmt.info("member_joined", {"id", …}, …)` builds the body `event=… key=value …` and hands it to `context.logger`. To mark the body as already logfmt, it passes the procedure a stack copy of the logger's `Scope` with `event_body` set. Foreign code cannot set that flag without constructing our type, so foreign text can never pass itself off as an event. A logger that is not ours, such as the test runner's, receives the body as plain text.
- **Foreign text is wrapped.** Any other text, such as `log.infof("…")`, becomes `event=message msg="<text>" source=<file>:<line>`. The quoting of [CONF-4b] keeps the line single and unforgeable. `Fatal` is written as `error`.
- **Request ids through the logger's data.** `httpd` decides each request's id: the incoming header when valid, otherwise one drawn by the server's `new_request_id`, which `web` implements with the core's code alphabet and `crypto.rand_bytes`. `httpd` echoes the id on every response head, its own 400/431/501 replies included. For the request's duration, `httpd` sets `context.logger` to a copy whose data is a request `Scope` on its own stack. Every line on that thread, ours or foreign, then ends with `request_id=<id>`. Background threads keep the scope with no id ([CONF-4g]). `httpd` therefore imports `logfmt`. It is a leaf package with no domain knowledge, and only `httpd`'s frame spans the whole request, response write included.
- **Presence.** `member_present` and `member_absent` are reported from `subscribe` and `unsubscribe`. Both run on the event stream's own connection thread, inside its request scope. That holds for a reset, a stall or an overflow too: the stream's thread detects each one and then unsubscribes in its handler's deferred cleanup ([CONF-4f]). So the subscription needs to carry nothing more. If another thread ever ends a subscription, the subscription must take a copy of its id.
- **The core does not log.** Following `Residency_Report`, the core reports through an `Activity_Report` callback (chamber created, member joined, obol rejected, member present or absent). `main` wires that callback to `web.log_activity`. The core imports neither `core:log` nor `logfmt`, so it stays free of output concerns, and its tests observe reports as data. `make check-arch` now forbids `core:log` and `../logfmt` in `core` and any project import in `logfmt`.
- **Where the format lives.** `logfmt` owns the whole line format: the timestamp, level names, quoting, foreign wrapping and the request id. `web` and `store` own the choice of event names and fields. One package defines what a line is, and one sink decides whether and where it goes.
- **Thread-start check.** `tools/thread_context_check.py`, run by `make check-arch`, fails on any `thread.create*` or `thread.run*` call in non-test server code that lacks an `init_context =` argument, so a new thread cannot silently drop its logs.

## Alternatives

- **A custom API only (attempt 1).** Its logger was installed only inside its own calls, so foreign `core:log` lines were dropped or printed raw. This was rejected by the user.
- **Set `context.logger` first thing in each thread proc.** This avoids the temp allocator caveat of `init_context`. But a check cannot see it at the call site, and an inline proc literal could forget it.
- **The core calls `core:log` directly.** That is possible now that the logger is standard. But the core's lines would then be either foreign `event=message` text or a dependency on `logfmt`, which the package rule forbids. The report callback mirrors `Residency_Report`.
- **Thread the request id through our call sites.** Foreign lines would miss the id, which [CONF-4e] requires.
- **A tag in the text or in `Logger.options` to mark our events.** A text marker can be forged by foreign text, and `Logger_Options` is a closed runtime enum.

## Consequences

- Any `core:log` call anywhere in the process produces a well-formed line on standard error, with its request id when it runs on a request's thread.
- Presence lines are written while the chamber's lock is held. A stalled standard error therefore stalls that chamber, and the mutex serializes every writer behind it. That is acceptable for a pipe or journald, and worth revisiting if the log ever goes somewhere slow.
- Each line costs one heap-built buffer and one write under a process-wide mutex. Revisit with a buffered writer thread if logging ever shows up in a profile.
- A thread started without the check, for example in a new package outside `server/src`, would log nowhere. The check covers all current product code.
