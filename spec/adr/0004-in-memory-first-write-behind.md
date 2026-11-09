# 0004. Make chamber state in-memory first, with write-behind to SQLite

- **Status:** Accepted
- **Date:** 2026-11-09

## Context

ADR 0003 kept the commit on the event loop and moved only the checkpoint off it. Commits still took up to 136 ms, once 250 ms, and each one stalled every stream, so the M0 latency gate had a tail that came only from storage.

The in-memory chamber is already authoritative at runtime. The commit before broadcast bought one thing: an acknowledged op surviving SIGKILL.

## Decision

An op is validated, sequenced, applied in memory, acknowledged, and broadcast with no disk I/O on the event loop. A non-blocking `append` on the persistence port serializes the record into a queue.

One writer thread owns the write connections. Every `flush_interval_seconds` (default 0.1) it writes each chamber's queued ops and projection in one transaction, in seq order, and logs `event=chamber_flushed`. It also runs SQLite's normal auto-checkpoint, so 0003's separate checkpoint worker is not needed. Static linking from 0003 stands.

A process crash may lose ops not yet written, and leaves a contiguous seq prefix. Abandoned chambers do not lose anything:

- The last subscriber leaving requests an immediate flush.
- Idle unload and eviction mark the chamber `Draining` and free it only when the writer reports completion. Draining is asynchronous so that it does not stall other chambers. A request during draining cancels the unload and keeps the memory copy.
- SIGTERM drains everything before exit.

A chamber with unwritten ops is never unloaded, and a failed write is retried. Chamber creation and image files stay synchronous.

[OPS-8] dedupe becomes an in-memory map rebuilt from the op log at load and capped at `op_log_retain`. `seq` resumes from the stored maximum, so a crash reuses lost seqs; clients only resync from a fresh snapshot, so this is not visible.

## Alternatives

- **Commit inline with background checkpoints (0003).** Keeps full crash safety, with the storage tail described above.
- **A dedicated writer that acknowledges after commit.** The op's own broadcast would still wait on the disk.
- **Write-behind plus an mmap'd journal.** Keeps full SIGKILL safety using the page cache, at the cost of a journal format, replay, and wraparound. Not worth it for a tabletop session.

## Consequences

Measured on the spike over ext4, 5 runs of about 4350 publishes: no event over 100 ms, worst 12.76 ms, and at most 229 µs on the loop for persistence. Five SIGKILLs under unpaced publishing lost 109 to 215 ops and each left a contiguous prefix. Closing the last stream flushed at once under a 60 s interval.

[PER-2b] and [PER-2c] were reworded and [PER-2d], [PER-2e], and `flush_interval_seconds` added, with user approval. The M2 gate changes accordingly.

The queue adds cross-thread ownership to reason about, and queued bytes count toward `max_loaded_bytes`. Unwritten ops are also lost on power failure, which was already out of scope. Revisit if a real session loses work that players notice.
