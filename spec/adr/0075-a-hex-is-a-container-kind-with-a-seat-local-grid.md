# 0075. A hex is a container kind with a seat-local grid

- **Status:** Proposed
- **Date:** 2026-12-07

## Context

Members want to stamp regular cells that visibly line up and move each cell's contents with it. The first experiment added a lattice snap to a room shape but left the square guide visible. Its invisible snap targets did not work well for members. The second experiment tried a separate kind and visible guide, but did not establish correct wire and persistence behavior.

ADR 0033 removed `hex` as a room shape; editing a six-sided room polygon remains useful. ADR 0062 bounds containment to two parent links.

## Decision

Use `kind: "hex"` in object adds, updates, snapshots, op events, stored projections and clipboard copies. Keep the common box fields and `rot: 0`; hex props are `orientation` (`flat` or `pointy`), `label`, `color` and optional `label_at`. Validate the resulting object's proportions and parent kind, using the existing refusal codes. A direct HTTP edit can change orientation with matching dimensions. The server does not infer geometry-based parenting or move children on a geometry patch.

A hex occupies the same containment level as a room: it can be under a frame or the world, and can hold ordinary objects, but not other containers. Existing cascade `deleted` ids, frame-release `effects`, batching and revert formats cover it without new op kinds or envelopes.

Keep each grid in the seat, not in chamber meta. The client derives the visible guide from the current action or selection. The lattice is fixed in world space for each orientation and size; it is never sent or stored. Snap off leaves the guide visible. Placed orientation is not edited in the board popover.

Keep storage's kind text and JSON props, with no table migration or `user_version` change. Keep the current clipboard envelope. No dependency changes.

## Alternatives

- **Bring back the room shape.** It hides stamping in a general shape picker, does not give the hex a separate tool identity, and does not solve the visible-guide problem on its own.
- **Snap against the square guide or to nearby objects.** The experiment exposed invisible snap targets; a neighbor-only rule also makes an empty map lack a stable tiling.
- **Allow nested hexes or save the grid in chamber meta.** Neither is needed for tile placement. Nesting changes ancestry and deletion rules; synced guides would make one seat's tool change another seat's board.

## Consequences

Existing supported chamber files and clipboard copies still read as before; no existing objects are converted. An older binary cannot load a chamber containing hexes. Older open tabs need a reload and clients without the new kind cannot use hex-bearing clipboard copies. Both wire orientations, child ops and restart need direct coverage; a rendered prototype does not establish them.
