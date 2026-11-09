# 0003. Link the SQLite amalgamation statically and checkpoint off the event loop

- **Status:** Accepted; the background checkpoint worker is superseded by 0004, the static linking stands
- **Date:** 2026-11-09

## Context

The plan calls for SQLite in one binary, with WAL and `synchronous = NORMAL`. The server flow commits before broadcasting, on the single event loop of 0002, so a slow commit delays every stream.

Short runs and tmpfs hid this. On ext4 on a SATA SSD, with SQLite's default auto-checkpoint, 5 streams receiving 4000 events showed p50 1.6 ms but stalls of 250 to 540 ms, about one commit in 500 to 800.

## Decision

Compile SQLite 3.54.1 from the amalgamation into `out/libsqlite3.a` and bind the few functions we need by hand. Link the whole binary with `-extra-linker-flags:-static`; the spike produced a 2.9 MB static executable that serves its `#load`ed page from any directory.

Set `wal_autocheckpoint = 0` on the writing connection, and run `PRAGMA wal_checkpoint(PASSIVE)` once a second from a worker thread with its own connection.

## Alternatives

- **Default auto-checkpoint.** Fails the latency gate as measured above.
- **A dedicated writer thread for all commits.** Other chambers would stop waiting on a slow commit, but the op's own broadcast still waits for its commit, and it complicates the ordering 0002 gets for free.
- **`synchronous = OFF`.** Gives up crash safety that [PER-2b] requires.
- **Link system SQLite.** Breaks the single-binary goal.

## Consequences

Background checkpointing removes most stalls but not all. Across 3 instrumented runs of about 4350 publishes each, typical latency stayed p50 1.3 to 1.6 ms and p99 about 3.5 ms in the main series. There were up to 3 commits per run over 50 ms, with a worst commit of 136 ms, and a few events therefore exceeded 100 ms. An uninstrumented run reached 250 ms. Server-side commit timing matched the outliers to within about 3 ms, so the remaining tail is the disk write itself, not the transport.

Those runs publish about 150 ops a second, far above a real session, so checkpoints and contention are more frequent than in play. Whether this tail meets the M0 gate is a human decision.

The WAL grows between checkpoints, bounded in practice by the one-second interval. Revisit with a writer thread or a preallocated WAL if the playtest shows visible hitches.
