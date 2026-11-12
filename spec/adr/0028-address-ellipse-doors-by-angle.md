# 0028. Address ellipse doors by angle

- **Status:** Superseded by 0030
- **Date:** 2026-11-12

## Context

On an ellipse, a `side` was a fixed point at one of eight compass angles and `t` was ignored ([ROOM-10d] in v0.19), so an ellipse could hold at most one door per side, enforced by `duplicate_ellipse_side` ([OPS-10e]). M3c places doors where they are clicked ([ROOM-12c]) and lets them be dragged around the outline ([ROOM-12b]); eight fixed slots cannot express either. Wall geometry has exactly two implementations, `wall.odin` and `model.js`, which must agree ([ARCH-8]).

## Decision

On an ellipse, `t` is the clockwise angle fraction from north: `θ = 360°·t`, and the wall point is `(w/2 + (w/2)·sin θ, h/2 − (h/2)·cos θ)` within the room box. `side` no longer affects the position; the client sets it to the compass point nearest the angle ([ROOM-10e]) so it still reads sensibly. This applies to doors and wall attachments alike, as [ROOM-10] already pairs them. Any number of doors fit on any wall ([ROOM-13]); [OPS-10e] and its error code are withdrawn. `θ` is the ellipse's parametric angle, so on a non-circular ellipse it differs from the geometric bearing from the centre; nearest-point search in the client uses the same parametrisation. `wall.odin` and `model.js` change in one commit, and the room scenarios check both layers against one table.

## Alternatives

- **Keep the eight slots and add more (16, 32).** Still slots, still a uniqueness rule, and still unable to place a door at the click.
- **Use the geometric bearing.** Matches the click visually on stretched ellipses, but needs an inverse at every resolve and differs from the shape's own parametrisation the renderer already uses.
- **Store an absolute `(x, y)` on the outline.** Breaks when the room resizes and makes the ellipse unlike every other shape.

## Consequences

Stored ellipse doors and attachments from earlier versions change position unless their `t` already matches their side: v0.19 ignored `t`, and clients sent arbitrary values. Chambers are not yet in production use, so no migration is planned; revisit if one is needed. Validation shrinks by one rule. The meaning of `side` on an ellipse is now advisory, which a future reader must not rely on for position.
