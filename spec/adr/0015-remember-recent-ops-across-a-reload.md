# 0015. Remember recent ops across a reload

- **Status:** Accepted; the rebuild of recent ops from the op log is superseded by 0042, the window, the per-client cap and the memory bounds stand
- **Date:** 2026-11-10

## Context

[OPS-8] (spec v0.12) promises that a retry returns the op's original seq only while the op is among its client's last 16 applied ops and was applied within the last 2 minutes. [OPS-8c] lets an op carry `age_ms`, the time it has been pending on its client, and rejects it as `stale_op` past 60000 ms. [OPS-10s] bounds `op_id` to 1 to 64 bytes. [PER-4] no longer ties dedupe to the truncated op log. These three numbers are protocol constants, not configuration.

The earlier design kept every key of the latest `op_log_retain` ops per live chamber, which with ids bounded only by the 64 KiB body could pin gigabytes (the open MEM defect in `spec/vtt-defects.md`). A restart or an unload and reload must still not forget a recent op, so the recent ops are rebuilt from the op log at load. The port's `load_chamber` runs on every `/c/{id}` miss, including page visits and joins (ADR 0007), so it is the wrong place for that read.

## Decision

The core keeps `Recent_Ops` per chamber: a map from `client_id` to that client's last 16 applied ops (`op_id`, seq, applied-at on the server clock), oldest first in a fixed array. Each applied op is remembered; a client's 17th op pushes out its oldest. A lookup ignores an op applied more than 2 minutes ago. The 250 ms chamber sweep drops expired ops and every client left with none, so memory follows the last 2 minutes of activity: at most 16 × (64-byte id + overhead) per client that applied an op in that time, independent of `op_log_retain`. The estimate still counts toward `max_loaded_bytes` ([MEM-4]). Rejected and no-op submissions are never remembered ([OPS-8b]). A key that appears twice keeps its first seq.

`submit_op` takes the op's age as a separate argument; it is not part of `Op`, so it is never applied, broadcast, or stored. The core checks, in order: the `op_id` length (`invalid_payload`), the age (`stale_op` over 60000 ms), then the recent ops, then validation. So a retry with age at most 60000 ms of an op still remembered returns the original seq, and an op over 60000 ms is rejected as `stale_op` even if it was applied. A client whose op went stale cannot learn whether it applied; it resyncs from the snapshot like any other client. The web adapter parses `age_ms` (absent is 0; negative, fractional, or non-numeric is `invalid_payload`) and the `op_id` bound before the core sees the op; a malformed retry still gets 400.

`Storage_Port` has `load_applied_ops(chamber_id, since) -> ([]Applied_Op_Id, ok)`: the ops applied at or after `since`, oldest first, each with its applied-at time. `ensure_chamber_loaded` calls it once, when it builds the live chamber, with `since` 2 minutes before now, and remembers the result, so the per-client cap applies as it does live. The store reads the op log newest first by its primary key and stops at the first row whose `ts` is older than `since`, so a load reads only the recent tail. `ts` has one-second resolution, so a row reports the end of its second and is never forgotten early.

## Alternatives

- **Keep the window capped at `op_log_retain`.** Memory grows with configuration and id length; this is the defect the spec change resolves.
- **Check `stale_op` only for ops not already applied.** A retry past a minute would still learn its seq, but the rule would depend on dedupe state; one rule for every op is simpler to state and test.
- **Add an index on `ts` and filter with `WHERE ts >= ?`.** Exact under clock steps, but a schema change; the newest-first scan costs the same rows without one.
- **Return the op ids from `load_chamber`.** One read instead of two, but every miss on a page visit or join would read them.
- **Dedupe in storage with `UNIQUE(client_id, op_id)`.** Rejected by ADR 0009: storage would judge the core's ops.

## Consequences

A retry after a restart answers its original seq if the op was written before the stop and is still within the window. Truncation of the op log ([PER-4]) is now independent of dedupe and can cut by any rule.

The load stops at the first row older than `since`. If the server clock steps backwards, rows after the step may sit behind an older-looking row and be missed, and a client may see a recent op re-applied after a restart. Both need a clock step and a restart within 2 minutes.

The core decides applied-at with its clock, while the store stamps `ts` with its own `time.now()` when it queues the op; both read the same wall clock, so they differ by microseconds.

A load still opens a second read-only connection, so the `SQLITE_BUSY` race with the writer that the plan describes can make `events` and `ops` answer 500. The threaded-transport spike in `spec/vtt-plan.md` decides how that is fixed: a busy timeout on the requesting thread, or, if the event loop stays, waiting for the chamber's drain and retrying off the loop, with 503 `storage_busy` as the last resort.
