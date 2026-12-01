# 0065. POIs share the ellipse shape

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

POIs can be points, rects or polygons, while rooms can also be ellipses. A member wants a circular POI for things such as wells, pools and towers. The existing `circle` icon only marks a POI; it does not provide a filled circular area. The §GOAL non-goals exclude ellipse POIs, and ADR 0035 makes `ellipse` room-only on the wire, so granting the request changes both that earlier restriction and the stored and transmitted POI props enum.

The client already has ellipse geometry for rooms: an ellipse is inscribed in its box, and hit-testing, line attachment and clipping use that outline. A sized POI otherwise follows rect behavior. The decision is therefore whether to reuse that model or introduce a distinct circle with an aspect-ratio invariant.

## Decision

A POI's `shape` MAY be `ellipse`, using the same wire and storage name and the same geometry as a room ellipse. Its `w` and `h` remain independent positive sizes: a square box draws a circle, and any other box draws an ellipse. There is no `circle` shape value and no `w == h` rule.

An ellipse POI follows rect POI behavior for click and drag creation, typed sizes, resize handles, labels, icons, clipboard operations, undo, sync and persistence. It also follows rect POI snapping: it can center on a room's outline, and a moved, pasted or duplicated ellipse smaller than one grid square snaps its center to the half-grid along the affected axis. Its drawn, hit-test and line-clipping outline is the ellipse rather than the box.

The selected and placing-tool shape pickers offer `point`, `rect`, `ellipse`, `polygon`, in that order, while `rect` remains the default. Converting an ellipse POI to a polygon traces 16 vertices as for an ellipse room. Converting a point POI to an ellipse gives it the same half-square box as converting it to a rect. The optional `circle` icon remains independent and unchanged.

ADR 0035's separate room and POI prop types and kind-named updates remain in force; only its room-only ellipse restriction is narrowed. Existing objects need no migration, and `MODEL_VERSION` stays at 9 because the change only adds an enum value and leaves every existing stored value's meaning intact. No compatibility promise is added for submitting the new value to an older server or taking new data back to an older build.

## Alternatives

- **A true `circle` with `w == h`.** This would always be mathematically circular, but would add a new wire name and an aspect-ratio invariant to typed sizes, handles and server validation. Rejected in favor of the existing ellipse model.
- **A `circle` alias with independent `w` and `h`.** This would match the requested word in the picker but would permit stretched circles and give rooms and POIs different permanent names for the same geometry. Rejected.
- **Only the existing `circle` icon.** This needs no format change and already distinguishes a POI, but cannot draw the requested filled circular area. Rejected.
- **Ellipse geometry without rect-style snapping.** This would create a third snapping category alongside rect and polygon POIs without a member-visible reason. Rejected; only the outline differs from rect behavior.

## Consequences

Members can place circular and elliptical POIs without learning a new editing model, and the server and client reuse the established room shape name. The shape-specific client branches must distinguish a sized ellipse POI from a point POI's radii-based dot, particularly when painting an icon.

Older chamber data loads unchanged. A newer server accepts and persists a value an older server rejects, so mixed-version deployment and rollback of chambers containing ellipse POIs remain outside the compatibility promise. The visual treatment remains subject to screenshot and human review; the contract fixes geometry and behavior, not pixel-level styling.
