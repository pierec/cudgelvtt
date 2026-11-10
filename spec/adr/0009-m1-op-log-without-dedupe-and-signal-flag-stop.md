# 0009. Land the op log without dedupe, and stop by a polled signal flag

- **Status:** Proposed
- **Date:** 2026-11-09

## Context

M1's `meta` ops need the write-behind path of ADR 0004, so the `ops` table and writer thread arrive one milestone before [OPS-8] dedupe. The plan's `ops` table carries `UNIQUE(client_id, op_id)`, and the writer retries a failed transaction. With no dedupe in the event loop, a client retrying an `op_id` would produce an op the database can never accept, and the chamber's writes would fail forever.

ADR 0004 requires SIGTERM to drain everything before exit. odin-http's graceful shutdown never finishes while an idle keep-alive connection is open: closing the connection leaves the scanner's `recv` pending, and `nbio.run()` waits for it indefinitely. A probe with one idle keep-alive connection hung for the full 6 s wait and needed SIGKILL.

## Decision

The `ops` table has no `UNIQUE(client_id, op_id)` constraint, in M1 or later. The core is authoritative for which ops exist, and storage persists what the core hands it without judging it. [OPS-8] dedupe is the in-memory map of ADR 0004 alone, arriving in M2; until then a retried `op_id` re-applies and takes a new `seq`. `PRAGMA user_version` goes to 2.

A write that fails for a reason retrying cannot fix, such as a constraint violation or a malformed row, is not retried forever. The writer retries only transient failures, such as a busy or locked database or an I/O error. On a permanent failure it logs the chamber's unwritten ops as lost, in the shape used at stop below, and carries on with the other chambers.

The server stops itself without odin-http's shutdown. `web` installs SIGTERM and SIGINT handlers that set one atomic flag, the event loop polls the flag every 100 ms, and `main`'s stop handler joins the writer thread and exits 0. Open sockets close with the process.

At stop the writer offers every chamber a final attempt, then retries failed chambers twice, 100 ms apart. Acknowledged ops that still cannot be written are logged as `event=chamber_ops_lost id=<chamber id> count=<ops>`, and the process exits with status 1 ([PER-7b]), so a supervisor watching only the exit status still sees the loss.

## Alternatives

- **Keep `UNIQUE` and make the writer ignore conflicts.** The op log would then disagree with the applied ops about `seq`, breaking the contiguous prefix of [PER-2c].
- **Keep `UNIQUE` and pull [OPS-8] dedupe into M1.** Pulls replay of the op log at load into this slice, which M2 owns.
- **Add `UNIQUE` in M2 as a backstop behind the in-memory map.** It acts only when the map has a bug, and then turns a stored duplicate into a chamber that can no longer be written. A second, storage-side authority for op identity also contradicts the core being the only one.
- **Fix `connection_close` in a patched odin-http.** Possible with the patch files of ADR 0008, but unnecessary: the stop path needs no graceful close of plain keep-alive connections, and exiting closes them.
- **A self-pipe to wake the loop at the moment of the signal.** Exact, but needs a pipe watched through `nbio`, for no observable benefit over a 100 ms poll at shutdown.

## Consequences

A retried op applies twice until M2. M1 clients send ops only from the UI of M3 or the test suite, so nothing sends retries yet.

SIGTERM normally exits within about 100 ms plus the final flush. A chamber whose database another process has locked costs about 3.2 s (three attempts, each up to the 1 s busy timeout), so stop time scales with the number of locked chambers: measured 3.28 s for one, 6.29 s for two, 15.4 s for five. Only out-of-band lock holders can cause this, since the writer is the only writer. In-flight requests and events still queued in user space are dropped at exit, which the client handles as a reconnect ([SYNC-6]). Events already handed to the kernel are delivered before the FIN.
