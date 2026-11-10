# 0014. Hand storage the state an op leaves

- **Status:** Proposed
- **Date:** 2026-11-10

## Context

M2 adds object ops and the `objects` projection. The plan pins the table ("one column per field, `props` stored as JSON of the union payload") and the wire envelopes ([API-2]), but not how storage learns what to write. An `update` carries only a patch, so something must merge it into the stored row. Domain rules live in the core, and storage persists without second-guessing it.

## Decision

The persistence port's `append_op` takes a `Projection_Change` next to the applied op: the chamber meta when it changed, whether the objects were cleared, the full objects that were added or updated, and the ids that were removed. The core fills it after applying the op, so storage writes rows (`INSERT OR REPLACE`, `DELETE`) and never merges a patch. The store renders the queued record (op payload and object rows) on the event loop, so the writer thread holds only its own strings.

The `objects` table is `id TEXT PRIMARY KEY, kind, parent, x, y, w, h, rot, z, props` (`WITHOUT ROWID`), with `props` as JSON of the kind's props. `PRAGMA user_version` goes to 4. As in ADR 0011, an older database is neither migrated nor refused; its writes fail permanently because it lacks the table.

The core types carry no JSON mapping ([ARCH-1], [ARCH-7]). `web` maps an op to its [API-2] envelope for `op` events, listing only a patch's set fields; `store` keeps its own mapping for `ops.payload` and `objects.props`, which need not match the wire byte for byte.

`web` parses props by their set of names, which differs per kind ([OBJ-7..11]), so an update's props parse without looking up the target. The core rejects props that do not match the object's kind with `invalid_payload`. A `kind` outside [OBJ-6] cannot be represented in the core, so `web` reports `unknown_kind` itself. The body parser reads all numbers as floats, so integer fields (`z`, note `size`, door `n`, image sizes) accept any integral value.

## Alternatives

- **Storage applies the patch with a column-wise `UPDATE`.** Storage would then re-derive state, and a room delete's effects would need their own SQL; a second place where op semantics live.
- **Hand storage the op only and let it replay.** Same objection, and the writer thread would need the chamber's objects.
- **Parse props by the target's kind.** Needs a core lookup during parsing, and an update to an unknown id could not be parsed before the core decides it is a no-op.

## Consequences

A later op with side effects (a room delete's unparenting) only adds objects to `upserted`; storage needs no new code. ADR 0012's full-state write fits the same shape: `cleared` plus every object plus the meta. Loading the projection back ([PER-3]) still needs a props decoder in `store`, which mirrors the one in `web` for the store's own format. The patch mapping exists twice, once per adapter, and a new patch field must be added to both.
