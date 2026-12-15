# 0012. Write a chamber's full state after a permanent op loss

- **Status:** Accepted; the hand-over on the event loop and writing later ops as usual before the full state lands are superseded by 0078, the outcome stands
- **Date:** 2026-11-10

## Context

ADR 0009 retries only transient write failures. A permanent one (a constraint violation, a corrupt database) logs `event=chamber_ops_lost` and drops the chamber's unwritten ops, and the writer keeps writing that chamber's later ops. The in-memory chamber stays correct and authoritative, but storage falls behind it. Later writes update only the objects their ops touch, so objects changed only by the dropped ops stay stale in the projection, and a reload would show them stale. The op log also gains a gap in `seq`, which [PER-2c] used to forbid.

The user decided on 2026-11-10 that a gap in the op log is acceptable if storage keeps a recent full state, and that losing op history (and so undo depth) after a reload is an acceptable cost.

## Decision

After a permanent failure drops a chamber's ops, the writer marks the chamber as needing a full write. Its next write stores the chamber's whole in-memory state, meaning meta, every object, and the current `seq`, in one transaction that replaces the projection. Ops applied since then are written as usual. The op log is not backfilled and keeps the gap.

If the full write fails transiently, the mark stays and the write is retried, as for ops. If it fails permanently, the chamber's unwritten ops are reported lost as before and the mark stays, so storage is never treated as current while it is behind.

[PER-2c] is reworded to match (spec v0.11): after a crash, storage holds each chamber's state as of some seq, with the projection agreeing on it, and the op log is a contiguous prefix except where a permanent failure dropped ops.

Mid-run losses still do not change the exit status. [PER-7b] counts only ops still unwritten at stop.

## Alternatives

- **Keep writing later ops as before.** No extra write, but the stored projection silently disagrees with memory, and a reload loses the dropped ops' effects without any sign.
- **Stop writing the chamber after its first loss.** Storage keeps a contiguous prefix, but everything after the loss is lost on a crash or reload, which is worse for the players.
- **Backfill the op log from memory.** The core keeps no op history to rebuild it from, and the op log serves only idempotency and audit in v1.

## Consequences

The writer needs the chamber's full state, not just its ops, so the core must hand it over through the persistence port, on the event loop and copied into the writer's queue like ops. That is the same data a `snapshot` carries, so it costs one snapshot-sized copy per loss.

Lands in M2, with the `objects` projection; in M1 the state is only meta. The op log's gap ends [OPS-8] dedupe for the dropped ops, which is already the case after truncation ([PER-4]). Revisit if permanent failures turn out to recur on one chamber, because each one then costs a full write.
