# 0069. Send a freed line's ends, not its props, in a delete's effects

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

When an object is deleted, the core converts each line end attached to it to Free at the object's last world center ([LINE-4]). The delete's event carried each conversion as `{id, patch: {props}}`, the line's whole props after the conversion. That followed ADR 0016, under which an effect uses an `update`'s patch mapping, and [OPS-3b], under which a patch's `props` are replaced whole. The op log stores the same effects in `ops.payload` (ADR 0016).

A delete's event therefore grew with the labels of the lines it freed. Freeing 60 lines labelled 200,000 characters made a 12 MB event from a delete op of a few hundred bytes, and every member downloaded it. ADR 0068 caps an op's event at 1 MiB; with whole props, that cap would refuse to delete any object whose attached lines carry about a mebibyte of labels.

Every subscriber already holds each line that a conversion changes: the snapshot and the ordered events give it the chamber's state as of the seq before the delete ([SYNC-2], [SYNC-3]). A conversion changes only the ends; the label, style and bends stay as they were ([LINE-4d]).

## Decision

- A line conversion's effect is `{id, points}`: the line's two ends after the conversion, each `{dx, dy}` or `{object}` as in [OBJ-14], and none of its other props ([LINE-4b]). There is one effect per line, as before, whether one end or both were freed.
- Clients set that line's `points` and keep its other props. The server still computes every conversion and clients apply it as given, so no client derives a conversion on its own.
- A frame's release keeps `{id, patch: {parent: "", x, y}}` ([FRAME-7b]), and a room delete's `deleted` ids are unchanged ([ROOM-6d]). `effects` therefore holds two shapes, told apart by their key: `points` or `patch`.
- `ops.payload` stores the same shape. Older rows keep whole props; nothing reads the op log.
- The core holds a conversion as the line's new ends, not as a copy of its props, so a delete no longer clones every freed line's label.

This amends ADR 0016's mapping for line conversions and leaves the rest of ADR 0016 standing.

## Alternatives

- **`{id, patch: {props: {points}}}`**, a props patch that lists only `points`. This keeps one effect envelope, but it contradicts [OPS-3b], and a tab opened before the upgrade would replace the line's props with it, losing the label, style and bends.
- **One effect per freed end**, such as `{id, end: "first", dx, dy}`. This is smaller still, but a line freed at both ends needs two effects on one id, and clients need a rule for combining them.
- **Clients compute the conversions from the delete**, so the event carries no effects. This makes the smallest events, but it reverses v0.7, which moved the conversion to the server so that clients never derive it and cannot drift from it.
- **An undo or a delete that names an earlier seq** instead of restating content. Members who joined later or reloaded do not hold earlier states, so the event would still have to restate them, and it changes §UNDO; it is a separate change.
- **Keep whole props and rely on the cap.** This needs no wire change, but deleting an object with long-labelled lines attached would be refused.

## Consequences

- A delete's event grows by about 100 bytes per freed line, whatever the line's label: deleting a note with 60 lines labelled 200,000 characters makes an event of a few kilobytes instead of 12 MB.
- A tab opened before the upgrade ignores the new effect, so it shows a freed line still attached to the deleted object until it reloads.
- Undoing a delete still restores each freed line from the client's own copy, whole props included, as an `update` ([UNDO-7c], [OPS-3b]). Undoing a delete that freed long-labelled lines is therefore still refused as `payload_too_large` ([MEM-1b]); that is a separate change.
- A reader of `ops.payload` must accept both shapes of a line conversion.
