# 0033. Polygon replaces the triangle and hex presets

- **Status:** Accepted
- **Date:** 2026-11-14

## Context

Rooms and shapes take a `shape` from `rect | ellipse | triangle | hex | poly` ([OBJ-7], [OBJ-8]). The popover's shape picker offered the four presets but not `poly`, so a polygon could only be click-drawn, and an existing rect or ellipse could not become one. Since ADR 0030 a polygon can draw any triangle or hex, and its vertices can be edited. The two fixed presets now duplicate it in a weaker form.

## Decision

- Withdraw `triangle` and `hex` from the `shape` enum on the wire, in the Odin and TypeScript types, and in [ROOM-10b]. The server rejects them like any other unknown shape.
- The shape picker offers `rect`, `ellipse` and `polygon` (wire value `poly`). Picking polygon for a preset turns its outline into `points`: a rect's four corners, or an ellipse's 16 vertices ([UI-2d]). With polygon chosen for a placing tool, a dragged box gives a four-cornered `poly` ([UI-33f]).
- `MODEL_VERSION` goes from 5 to 6. As in ADR 0032, loading does not check it, so a stored triangle or hex row simply no longer loads.

## Alternatives

- **Remove them from the picker only.** No format change, but the model would keep two shapes that nothing in the UI can create, and the picker could not show an existing triangle or hex.
- **Migrate stored triangles and hexes to `poly`.** This is migration code for data that has no compatibility promise before v1.

## Consequences

- One outline mechanism, `poly`, covers every non-rect, non-ellipse room, and every such room can be edited by vertex.
- **No migration.** Chambers holding triangles or hexes are dev data.
- **Reconsider** if a deployed chamber must survive. Rewriting each triangle or hex row (and op payload) to `poly` with the former [ROOM-10b] points as fractions would do it.
