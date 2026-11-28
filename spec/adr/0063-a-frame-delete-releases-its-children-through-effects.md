# 0063. A frame delete releases its children through effects

- **Status:** Proposed
- **Date:** 2026-11-29

## Context

A frame only groups (ADR 0062), so deleting it must not delete a level of the map: each of its children stays where it is in the world, world-parented ([FRAME-7]). Something has to rewrite those children's `parent`, `x` and `y` in the same op, with one `seq`, for every member.

Op events already carry server-computed `effects`, `{id, patch}` entries the client applies as given ([LINE-4b]). ADR 0016 and ADR 0047 limited them to line conversions, `{id, patch: {props}}`. The client applies effects generically, and its undo history inverts them, re-attaching line ends ([UNDO-7c]); supersession counts every object an effect names ([UNDO-14]).

## Decision

When a frame is deleted, the server patches each object whose `parent` is that frame to `{parent: "", x, y}`, with `x, y` its world anchor, inside the delete, and carries each patch as an effect on that delete's event ([FRAME-7b]): at the top level for a plain delete, and on that delete in `op.ops` for a batch ([SYNC-11b]). `effects` widen from props patches to any object patch. A frame delete makes no line conversion, since nothing attaches to a frame, so an effect never names an object twice. A room in the frame keeps its own children; only direct children are released.

The store writes these effects into `ops.payload` like line conversions. Undoing a frame delete re-adds the frame and inverts the effects, returning each released child to the frame at its former position in one batch ([UNDO-7e]).

## Alternatives

- **A client batch: reparent the children, then delete the frame.** No format change, but it races: a child another seat adds to the frame just before the delete applies would be refused or left pointing at a deleted parent, and the batch grows with the frame's contents on the client.
- **A `released` id list beside `deleted`.** Mirrors ADR 0047, but every client would recompute world positions and need new undo code, while the server already knows the positions and the effects path already applies and inverts patches.
- **Delete the children with the frame, like a room.** Rejected by the user: a frame is grouping, and deleting it should not wipe out a level.

## Consequences

Clients and the op-log reader must accept effects that patch `parent`, `x` and `y`, not only `props`. A frame delete's event and payload grow with the number of its direct children, bounded by the object quota. Another seat's undo step on a released child is superseded by the release, as for any effect. Revisit if another kind ever needs a delete to change more than its direct children.
