# 0015. Rebuild op identity when a chamber goes live

- **Status:** Proposed
- **Date:** 2026-11-10

## Context

[OPS-8] dedupe is an in-memory map of `(client_id, op_id) -> seq`, rebuilt from the op log at load and capped at `op_log_retain` (ADR 0004, ADR 0009). [PER-4] lets only truncation end dedupe, so a restart or a later unload and reload must not. The port's only read, `load_chamber`, runs on every `/c/{id}` request that misses the loaded chambers, including page visits and joins (ADR 0007), so it is the wrong place for a read of up to 100k rows.

## Decision

`Storage_Port` gains `load_applied_ops(chamber_id, limit) -> ([]Applied_Op_Id, ok)`, the latest `limit` ops of the log, oldest first. `ensure_chamber_loaded` calls it once, when it builds the live chamber, with `limit = op_log_retain`; it now reports failure, and `events` and `ops` answer 500 when it does.

The core keeps an `Applied_Ops` window per chamber: a map from `(client_id, op_id)` to seq, and a FIFO of the same keys in seq order. Each applied op is remembered; when the window exceeds `op_log_retain` entries, the oldest is forgotten. Rejected and no-op submissions are never remembered ([OPS-8b]).

`submit_op` checks the window before validating, so as far as the core is concerned a retry answers the original seq whatever its body now holds. The web adapter still parses the body first, so a malformed retry gets 400. A key that appears twice in an old log (ADR 0009 allowed it before M2) keeps its first seq.

## Alternatives

- **Return the op ids from `load_chamber`.** One read instead of two, but every miss on a page visit or join would read the window.
- **Dedupe in storage with `UNIQUE(client_id, op_id)`.** Rejected by ADR 0009: storage would judge the core's ops.
- **Keep the window only in memory.** A restart would re-apply a retried op under a new seq, which [PER-4] does not allow.

## Consequences

A retry after a restart answers its original seq, as long as the op was written before the stop.

Memory is bounded only by the op body limit. `op_id` is limited only by the 64 KiB op body ([MEM-1b]), and each remembered key is a heap copy of `client_id`, NUL, and `op_id`. One member sending ops with ids of about 60 KiB can pin about `op_log_retain` × 64 KiB, roughly 6 GB, in a single chamber, and [MEM-4b] keeps eviction from reclaiming a chamber with live subscribers. Nothing counts the window toward `max_loaded_bytes`. Even with uuid-sized ids a full window is about 15 MB, so 64 chambers come to about 1 GB: the plan's `MemoryMax=1G` rail, against its worst-case estimate of about 400 MB. The fix is a human decision, tracked in `spec/vtt-defects.md`: cap `op_id` length in the spec, lower the `op_log_retain` default ([CONF-3]), or accept the cost and revise the budget.

Loading is not cheap. Rebuilding the window reads up to 100k rows on the event loop, clones 200k strings into the temp allocator, then copies the keys into the chamber's allocator. That is far more than ADR 0007's "one short read", and it can stall every stream at the first `events` or `ops` miss. It also adds a second read-only open per load, so once chambers unload, the `SQLITE_BUSY` race with the writer that the plan describes will make `events` and `ops` answer 500.

The window forgets by count at `op_log_retain`. The store does not truncate the op log yet, and the plan's truncation cuts by seq range, which stops matching the count once a permanent write failure leaves a gap (ADR 0012). When [PER-4] truncation lands, it should drop the same ops the window forgets.
