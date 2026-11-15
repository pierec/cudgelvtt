# 0038. A batch op applies several ops atomically

- **Status:** Proposed
- **Date:** 2026-11-15

## Context

Multi-selection (spec v0.37) makes actions that change many objects common: a group move, a multi-object paste, a bulk delete, front/back on several objects, and their undo and redo. Sent as one op per object, they reach other members one object at a time over as many round trips ([SYNC-10]), and a rejection part way through leaves the action half applied, which undo then has to stop part way through as well ([UNDO-11]).

## Decision

- A new op type `batch` carries an ordered list `ops` of `add`, `update` and `delete` ops: `{op_id, type: "batch", ops: [...]}` ([API-2], [OPS-12]). A sub-op has the shape of the plain op without `op_id` and `age_ms`. `op_id`, dedupe and `age_ms` belong to the batch ([OPS-12e]). An empty list, a `clear`, `meta` or nested `batch`, or a sub-op carrying `op_id`, `age_ms` or `effects` is `invalid_payload` ([OPS-12f]).
- The core applies the sub-ops in order, each validated against the state the earlier ones left ([OPS-12b]), so one batch can add a room and then its children, or objects and then a line attached to them.
- A rejected sub-op rejects the batch with its code, and nothing is applied, persisted or broadcast ([OPS-12c]). A sub-op naming an unknown id is skipped, as a plain op on one is a no-op ([OPS-12d]); a batch whose every sub-op is skipped answers `{seq: null}`.
- An applied batch takes one `seq` and is one `op` event. `op.ops` lists only the applied sub-ops ([SYNC-11]). Each `add` carries its assigned `z` ([SYNC-3b]), and each `delete` carries its own `effects` ([SYNC-11b]). The event's top-level `effects` is empty.
- The op log records one row of type `batch`, whose payload is the applied sub-ops with their effects. The projection takes the combined upserts and removals of the batch in one `Projection_Change`.
- Rollback: the core works on the objects the batch touches before committing them to the chamber, so a rejection leaves the chamber untouched. It is a snapshot restored on rejection: the ops apply to the live chamber, under the chamber's lock, and the first time an op touches an object (the target of an `add`, `update` or `delete`, or an object changed by a delete's effects) the core keeps a copy of it as it was, or notes that it was absent. A rejection puts every touched object back from those copies, and nothing is recorded, persisted or broadcast before the last op has applied, so no one sees the intermediate state. The same record of touched objects yields the batch's `Projection_Change`: each touched object that is live afterwards is upserted, and each that was live before and is gone is removed. A scratch copy was not chosen because every validation rule (live room parents, attachment targets, the next `z`, the object quota, a delete's effects) reads the chamber's objects directly and would have to read through an overlay instead.
- The client sends every user action, undo or redo of several ops as one batch, and a single op plain ([SYNC-12]). An undo of a batch step is one batch of the inverses in reverse order ([UNDO-15]).
- [MEM-1b]'s default rises from 64 KiB to 256 KiB, so a large group fits in one body. The limit stays one value for every op type.

## Alternatives

- **One op per object.** No wire or storage change, but others see a group arrive piece by piece, and a rejection or race leaves it half applied.
- **Client splits large groups into several batches.** Any selection could be sent, but atomicity would be lost for exactly the largest groups.
- **Reject or no-op the whole batch on a vanished target.** Strictly atomic, but a large move would be lost, without a notice in the no-op case, because someone deleted one note a moment earlier.

## Consequences

- Group changes land at once for every member, and an undo of one is never half done.
- The core, the web JSON mapping (including its nesting depth limit), the store writer and the client's history all learn a sixth op type.
- One op can now hold four times as many bytes in memory and in the op log.
- **Revisit** if batches ever need `clear` or `meta`, or a rejection must name the sub-op that failed.
