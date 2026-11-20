# 0049. Lines carry a weight, a dash and bends

- **Status:** Proposed
- **Date:** 2026-11-20

## Context

Lines were built for corridors: thick, cased and routed `straight` or `elbow` between their ends ([OBJ-14] before v0.65). In playtesting the GM avoided them because they stuck out. Lines are now for diagramming: a connector from a note or image to a room, and trails of different styles between POIs on an overland map. A prototype of freehand-drawn curves through editable bend points, styled by weight, dash and ink, was received as simple to use. Bends and styles must look the same to every member, so they are props; the line prop set is part of the wire format (`add` and `update` ops, snapshots, events, delete effects) and of the storage format (the stored props JSON of each line), so changing it is a format change.

## Decision

A line's props become `weight` (`hair` | `fine` | `bold`), `dash` (`solid` | `dashed` | `dotted`), `color`, `label`, `points` and optional `bends` ([OBJ-14], [OBJ-14c]); `label_at` stays optional as before.

- `bends` is an array of at most 32 `{"dx", "dy"}` points relative to the line anchor, like a Free end. It is a separate prop rather than extra entries in `points`, so the delete conversion ([LINE-4]), attachment validation ([OPS-10y]), the clipboard and every reader of the two ends still see exactly two ends. A delete never converts bends ([LINE-4d]).
- Bends are fixed in the world ([LINE-6]). Moving an attached object changes only the curve's ends; moving the line itself moves its anchor, and with it the bends ([UI-37g]).
- The server omits an empty `bends`, as it omits a missing `label_at`, so a line without bends has one shape on the wire.
- The server's zero values are the defaults: `fine` and `solid` come first in their enums.
- An op carrying `width` or `route` (unknown fields), an unknown weight or dash, or a malformed bend is refused with `invalid_payload` ([OPS-10o]); more than 32 bends is `invalid_line` ([OPS-10x]). This includes a board copy made before the deploy and a stale tab, as with ADR 0045 and ADR 0046.
- Stored lines are not migrated. The store decodes line props leniently: a stored `width` or `route` is ignored, and such a line loads as `fine`, `solid` and without bends, keeping its color, label and ends. It is written back in the new shape on its next change.
- The curve itself, a centripetal Catmull-Rom spline through the ends and bends, exists only in the client ([ARCH-10]); the server stores and validates points, never geometry.

## Alternatives

- **Bends relative to the chord between the ends (`{t, n}`).** Tried in the prototype's second round: a bow turned with a moved room, but it also grew and shrank with the distance between the ends and swept through other rooms. Rejected by the user in favor of bends staying where they were drawn.
- **Bends as extra entries of `points`.** One array, but every reader of the two ends, the delete conversion and attachment validation would have to tell ends from bends. Rejected.
- **Pen-tool Bézier handles.** More control, but two handles per point read unlike polygon editing, and a freehand stroke does not produce them directly. Rejected for a through-points spline.
- **Keeping `route` (`straight`, `elbow`) beside curves.** Elbows served corridors, which are abandoned; three routes would need a picker and a rule each. Rejected.
- **Mapping a stored `width` to a weight.** Every line so far used the default width of 4, so the mapping would carry no information. Rejected.
- **Accepting `width` and `route` and ignoring them.** A stale client would keep working, but the prop set would vary between clients. Rejected for consistency with [OBJ-1c] and ADR 0046.

## Consequences

Lines draw as light, styled curves, and a near-straight drag still gives a two-end connector. Existing elbow lines are drawn straight after the deploy, since the server cannot turn an elbow into bends. Moving an attached room can pull a curve across other objects; members fix it by dragging the bends. Two members editing one line at once resolve last-write-wins on the whole prop set, so one member's bend move can undo another's dash change, as with polygon points today. A board copy holding a line made before the deploy is refused when pasted, and a stale tab's line ops are refused until it reloads. The store must keep decoding line props leniently; a stricter decoder would need a migration of stored lines first. Arrowheads remain out of scope; adding them would be another prop and another record.
