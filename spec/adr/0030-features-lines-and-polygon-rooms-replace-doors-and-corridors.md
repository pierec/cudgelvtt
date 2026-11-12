# 0030. Features, lines and polygon rooms replace doors and corridors

- **Status:** Proposed
- **Date:** 2026-11-12

## Context

M3c made doors and corridors richer, and every gain made them more special. A door lived inside its room's `props.doors`, so it needed its own sub-selection, drag gesture, numbering, clash rule, wall address, ellipse angle (0028), a door form of corridor attachment, and `effects` on `update` (0027). A corridor end addressed a wall by `side` and `t`, so the server and client shared wall geometry ([ARCH-8]). Its routes (0029) took their stubs from wall normals. Editing door and room labels inline added one more widget. Meanwhile rooms could only be preset shapes, so an L-shaped passage could not be drawn at all.

## Decision

- **Doors become features.** A `feature` is an ordinary child object: a small square with `color` and `label`, placed by the feature tool, and parented like a note. It can stand outside any room ([OBJ-15], [UI-26]). It is selected, moved, resized and deleted like any object. Numbers and the clash rule go.
- **Corridors become lines.** A `line` has exactly two ends, each Free `{dx, dy}` or Attached `{object}` to any live object other than a line ([OBJ-14], [LINE-2]). The line also carries `width`, `color`, `label`, and a `route` of `straight` or `elbow`, since `manual` goes. The client draws a line between the objects' centers and clips it at their drawn outlines ([UI-17], [UI-17e]). The server checks only that an attachment names a live object other than a line.
- **Deletes convert attached ends.** Deleting an object converts the line ends attached to it to Free at its last world center, carried as `effects` on the `delete` ([LINE-4]). No `update` carries `effects` any more ([SYNC-3]).
- **Rooms and shapes can be polygons.** A room or shape may be `poly`, with 3 to 64 `points` as fractions of its box ([OBJ-16], [ROOM-10f]), so moving and resizing work unchanged. Vertices are drawn by clicks, then moved, inserted and removed with handles ([UI-27], [UI-28]).
- **Hit-testing and containment follow the drawn outline,** not the box ([UI-7c], [ROOM-2]).
- **Labels are edited in the popover** ([UI-29]). Rooms, shapes, features and lines may carry `label_at`, a dragged offset from the default position ([OBJ-17], [UI-30]).
- **Wall addressing and its server geometry are removed:** `wall.odin` and the [ROOM-10] table go. Outline geometry lives only in the client ([ARCH-10]).

This supersedes 0027, 0028 and 0029.

## Alternatives

- **Keep doors as room props, but make them selectable.** The sub-selection, numbering and wall address would all stay, and the special cases would grow rather than shrink.
- **Features with a wall address.** Doors would stay on the wall when a room is resized, but wall geometry would stay on the server too. The user prefers realigning by hand after drastic resizes.
- **Lines attached to a point on the outline (`side`, `t`).** This gives finer control of where a line meets an object, but it keeps the shared wall geometry. Attaching to the whole object follows the object anywhere with no server geometry, as diagram tools do.
- **Polygons in absolute room-local units.** Resizing would no longer scale the shape, and `w`, `h` would stop describing the object's extent for containment and the size readout.

## Consequences

- **Removed:** the server loses wall geometry, door validation and update `effects`; the client loses the door code paths. Selection, popover, z-order, undo and containment now apply to features unchanged.
- **Doors no longer stay on walls.** A feature placed on a wall stays where it is when its room is resized ([ROOM-7]), and lines track whole objects, not a point on a wall.
- **Polygon vertex edits** that move the box anchor shift the room's children, as a resize from the top-left already does.
- **No migration.** Stored chambers with doors or corridors are dev data and are not migrated.
- **Reconsider** if tables want doors that stay on walls through resizes, or lines that meet a chosen point on an outline.
