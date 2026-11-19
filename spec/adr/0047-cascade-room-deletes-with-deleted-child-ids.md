# 0047. Cascade room deletes with deleted child ids

- **Status:** Accepted
- **Date:** 2026-11-19

## Context

Deleting a room used to unparent its children and carry each conversion as an effect ([ROOM-6], [ROOM-6b]). The revised contract deletes the children with the room ([ROOM-6c]). Members still need one `op` event and one `seq` for the action ([SYNC-3]), and the client needs to know which objects vanished so its projection and undo history follow the event.

ADR 0016 pinned the event and `ops.payload` shape for a room delete: `{id, patch}` effects for the objects a delete changed. A deletion is not a patch, so the existing `effects` array cannot express the cascade without changing what "effects" means. The projection already records removals in one `Projection_Change`, so no table schema changes are needed; only the serialized applied event needs a new field.

## Decision

An applied `delete` event carries `deleted`: an array of the ids of the children removed by that delete. For a plain delete it sits at the top level of the event, next to `effects`; for a delete inside a batch it sits on that delete in `op.ops`, as effects already do ([SYNC-11b]). Other op events carry `deleted` as an empty array.

`core.Op` gains the same field for an applied delete. `web` writes it to the event, and `store` writes it into `ops.payload` next to `effects`, omitting it when empty as effects are omitted. Rows written before this change have no `deleted` key and read as an empty array: no migration and no `user_version` bump. Line conversions for the room and for each deleted child stay `{id, patch: {props}}` effects on the same event ([LINE-4c]), ordered by id as ADR 0016 says.

The client removes the `deleted` ids from its model when it applies the event, records their objects before the delete, and undoes the step with one batch that adds the room before its children ([UNDO-7d]). Supersession counts `deleted` ids as objects the step changed ([UNDO-14]).

This supersedes ADR 0016's room-delete half. Its decision to keep effects in `ops.payload` and its `{id, patch}` patch mapping still hold for line conversions.

## Alternatives

- **Carry the cascade in `effects` as deletion-shaped entries.** No new field, but `effects` would stop being patches; history, supersession and the store decoder would each need a union of patch and delete, with no gain over a named array.
- **Have the server rewrite the delete into a batch of deletes.** Reuses the batch wire, but a plain submitted delete would echo as a different op type, the server would have to order child deletes before the room so inverse adds apply, and the stored payload type would change from `delete` to `batch`.
- **Emit one delete event per child.** No format change, but children would arrive in separate seqs after the room vanished from the projection, breaking one-action-one-seq and atomic visibility for every member.

## Consequences

Clients and the op-log reader must accept the new `deleted` key. Room deletes whose room holds many children get larger event and payload arrays, bounded by the chamber's object quota. Undo of a cascaded delete is one batch of adds, so a child id reused by another member between the delete and the undo is caught by supersession or, in a race, rejects the whole batch with a notice. Revisit if deletes must ever cascade through a non-room parent.
