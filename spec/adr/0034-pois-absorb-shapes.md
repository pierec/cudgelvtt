# 0034. POIs absorb shapes

- **Status:** Proposed
- **Date:** 2026-11-14

## Context

Shapes ([OBJ-8]) and POIs ([OBJ-15]) are both labelled, colored marks that contain nothing. They differ mostly in name and in which tool places them: a POI is a one-cell rect, and a shape is a rect, ellipse or polygon that may rotate. Two tools for one idea crowd the toolbar. Meanwhile, POIs snapped only to grid intersections, so a door or statue could not sit in the middle of a cell or halfway along a wall.

## Decision

- Withdraw the `shape` kind from the wire, from the Odin and TypeScript types, and from [OBJ-6]. The server rejects it as `unknown_kind`.
- `poi` props gain `shape` (`point | rect | poly`) and `points` when `poly` ([OBJ-15]). This enum is separate from the room `shape` enum: `ellipse` is a room-only shape, and `point` is a POI-only one. Either sent on the wrong kind is `invalid_payload`. Polygon validation ([OPS-10z]) covers POIs as it covers rooms.
- A `point` POI has `w = h = 0`, and its anchor is the point ([OBJ-15b]). [OPS-10n] requires zero size for lines and points, and a positive size for everything else.
- POIs keep `rot == 0`. Rotated marks and ellipse marks go away with shapes.
- The POI tool takes over the shape tool's role, with a shape picker in its options. POI geometry snaps to half a grid period ([UI-8c]); every other object keeps the full grid.
- `MODEL_VERSION` goes from 6 to 7. As in ADRs 0032 and 0033, loading does not check it, so a stored `shape` row no longer loads.

## Alternatives

- **Keep shapes and add point POIs.** This keeps two tools that overlap almost completely.
- **Make POIs a superset, with ellipse and rotation.** Nothing is lost, but rotation then returns for a structural kind ([OBJ-5b]) that lines attach to. Rotation was the shapes' only use that POIs lack, and the user chose to drop it.
- **Migrate stored shapes to POIs.** That means migration code for data that has no compatibility promise before v1.

## Consequences

- One tool and one kind cover every mark on the board, from a door (a point or a rect on a wall) to an altar (a polygon).
- A zero-size object becomes legal outside lines. Geometry that divided by `w` or `h`, or treated the box as an outline, must handle points: a point's drawn outline is its dot ([UI-31d]).
- **No migration.** Chambers holding shapes are dev data.
- **Reconsider** if a deployed chamber must survive. Rewriting each `shape` row and op payload as a `poi`, with an ellipse traced as a 16-vertex `poly` and rotation dropped, would do it.
