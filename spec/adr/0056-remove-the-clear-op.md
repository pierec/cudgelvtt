# 0056. Remove the clear op

- **Status:** Proposed
- **Date:** 2026-11-25

## Context

The board's clear control went away in v0.60 ([OPS-6b]); no client path sends a clear op. The server still accepts one, clears the whole chamber, records a `cleared` projection change for storage, and every client empties its undo and redo history on a clear event ([OPS-6], [UNDO-12b]). One unused op type therefore keeps a chamber-wide destructive path in the core, `web`, `store` and the client, and keeps a type in the [API-2] envelope set that no member action can produce. Removing it changes the wire format and the shape of the persistence port's change record, which accepted ADRs describe, so the choice needs its own record.

## Decision

`clear` is not an op type ([OPS-1], [API-2]). A POST whose op has `type: "clear"` is rejected with `invalid_payload` as any other unknown op type is ([OPS-10o]); nothing is applied, persisted or broadcast. The core enum, the `web` parser and wire envelope, the batch allowance, the client's draft and applied op types, the model's event application and the client's history-clearing event path all lose their clear branches. The persistence port's `Projection_Change` loses `cleared`, and the store's remove-all path goes with it.

Existing chambers keep their write-only `ops.payload` rows of type `clear` (ADR 0042): the projection already reflects the clear those rows recorded, so nothing reads them back and no migration is needed. `MODEL_VERSION` is unchanged, in line with ADR 0011's treatment of pre-v1 databases. ADR 0014's `cleared` clause and ADR 0038's clear-in-batch rejection clause are narrowed by this record; their other decisions — the projection-change handoff, the objects table, the two JSON mappings, and batch atomicity, replay and op-log recording — stand.

## Alternatives

- **Keep accepting `clear` as a no-op.** Old clients would get a benign `{seq: null}` answer, but the server would still recognise the type, leaving a hidden branch and a chamber-wide destructive shape in the wire format for a path no member can take.
- **Migrate or version the stored clear rows.** The op log is write-only and the projection is already correct, so rewriting rows or bumping `MODEL_VERSION` would add migration risk to data nothing reads.
- **Keep `cleared` in `Projection_Change` but stop setting it.** Smaller diff, at the cost of a dead field in the port and a misleading ADR 0014.

## Consequences

No client can empty a chamber in one op, and no event can wipe a seat's undo or redo history. A cached client from before v0.60 gets a failed-op notice for a clear it tries to post; its board is unchanged. No new wire field or storage table is introduced — the allowed op set and the change record only shrink. If a bulk wipe is ever wanted, it should be a batch of `delete` ops, which other members already see land atomically. Revisit if a real migration policy for old databases arrives, since those old clear rows will still be present in the write-only log.
