# 0016. Store a room delete's effects in the op payload

- **Status:** Proposed
- **Date:** 2026-11-10

## Context

A room delete changes other objects: the core unparents the room's children ([ROOM-6]) and frees the corridor points attached to it ([CORR-4]). The spec pins the wire shape: an `op` event is `{seq, client_id, op, effects}`, and each effect is `{id, patch}` ([SYNC-3], [ROOM-6b], [CORR-4b]). The plan makes `Op_Applied` with its `effects` "the only persisted event" and the `ops` row its serialization, but `ops.payload` so far holds only the op ("JSON of the op", ADR 0014). Nothing pins whether a stored row keeps the effects.

## Decision

`core.Op_Applied` carries `effects: []Effect`, where `Effect` is `{id, patch: Object_Patch}`. The core computes them while applying the delete, changes the objects in memory, and hands the changed objects to storage in the same `Projection_Change` (`upserted`) as the removed room, so the projection is written in the op's transaction (ADR 0014). Effects are ordered by object id.

`web` renders each effect with the same patch mapping as an `update` op, listing only the fields the effect sets: `{parent: "", x, y}` for a child and `{props}` for a corridor. `store` adds an `effects` array to `ops.payload` next to the op's fields, with the same `{id, patch}` shape, omitted when empty, so an `ops` row stays a full record of the applied event. No table schema or `user_version` changes.

Wall resolution ([ROOM-10]) is a pure core function, `wall_point`, returning a point relative to the room's anchor.

## Alternatives

- **Keep `ops.payload` as the op only.** The projection already holds the result, so nothing reads the effects back today, but the log would no longer be the serialized `Op_Applied` the plan describes, and an undo-aware or audit reader could not tell what a past delete converted.
- **Emit the conversions as separate `update` ops with their own seqs.** Contradicts [ROOM-6b] and [CORR-4b], which put them in the delete's `effects`, and breaks one op per user action.

## Consequences

Payloads of room deletes grow with the number of children and attached corridors. A future reader of `ops.payload` must accept an optional `effects` key. The patch mapping now serves effects in both adapters, so a new patch field still needs adding only once per adapter.
