# 0062. Frames group rooms and objects two levels deep

- **Status:** Proposed
- **Date:** 2026-11-29

## Context

Members want to name a region of the map, such as "Lower Abbey" or "Wyrmwood", and move what lies in it as one. Until now rooms were the only containers and the hierarchy was flat: a room never had a parent ([ROOM-1], [ROOM-1b]). A grouping above rooms needs a new object kind on the wire and in storage, and a change to the parent rules the server enforces, which ADR 0016 and the [OPS-10] codes pinned to rooms.

An `/experiment` prototype settled the member-visible behavior (spec v0.98, §FRAME). This record covers the formats and rules that are hard to reverse.

## Decision

`frame` is a new object kind ([OBJ-6]). Its props are a line's border styling and a label: `weight`, `dash`, `color`, `label`, and optionally `label_at` ([OBJ-18], [OBJ-17]); its `rot` is always 0 ([OBJ-5b]). It reuses the core's `Line_Weight` and `Line_Dash` enums and the colour check of [OBJ-13].

The hierarchy is at most two levels deep: frame, room, object ([ROOM-1], [FRAME-1]). A frame never has a parent. A room's parent is empty or a frame. Any other object's parent is empty, a room or a frame. Coordinates stay relative to the parent's anchor, so an object in a framed room adds two anchors ([OBJ-2b]); the server follows parent pointers at most twice when it needs a world position.

The server enforces the kinds, never geometry ([ARCH-10]). Two codes replace `parent_not_room` and `room_cannot_have_parent`:

- `parent_not_container` ([OPS-14]): an object other than a frame whose `parent` names no live room or frame;
- `invalid_parent` ([OPS-15]): a frame with any parent, or a room whose parent is a room.

Lines do not attach to frames ([LINE-2], [OPS-10y]); a frame only groups.

Storage keeps the kind as its text name and the props as JSON, as for every kind, so no table changes and no `user_version` bump. The client embeds with the binary, and it shows any code it does not know as written, so renaming the codes needs no client mapping.

The same change makes a resize that moves a container's anchor keep its children in the world ([ROOM-7b]). This is a client batch of ordinary updates, not a format change. Each child's update names its parent with its offset coordinates ([ROOM-4]), so a child another seat reparents before the batch applies keeps the position it was given rather than taking the offset against its new parent; a child another seat adds in that window is not offset, and shifts with the anchor as before. It applies to rooms as much as to frames, since a frame made the old shift visible.

## Alternatives

- **A frame as a room shape.** No new kind, but a room cannot hold rooms without the same parent-rule change, and rooms fill, draw beneath, and take children by a different rule.
- **Nested frames.** More expressive, but unbounded depth costs every world-anchor walk, every copy and every hit test, and nobody asked for it.
- **Keep the old codes and reword them.** No scenario changes, but both names would lie in member-visible refusal notices.
- **Frames drawn below rooms.** Rejected in the prototype: a room on the frame's edge hid the border.

## Consequences

An older binary cannot load a chamber that holds a frame, since it knows no `frame` kind: downgrading past this release is unsupported. A client older than this release, still open in a tab, receives frames it cannot draw until it reloads. Copies on the system clipboard that hold frames paste only into this release or later. Clients and tools that matched the two retired codes must use the new ones. Revisit if members ask to nest frames or to frame other frames' contents.
