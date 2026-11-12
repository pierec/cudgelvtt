# 0029. Corridor routes

- **Status:** Superseded by 0030
- **Date:** 2026-11-12

## Context

Corridors are drawn point by point and stored as those points ([OBJ-11]). For mapping at the table this is slow: most corridors join two doors, and the user wants a tidy connector, not a hand-drawn path. Storing a derived path would freeze it, so it would not follow a moved room or door ([CORR-3b]).

## Decision

Corridor props gain a required `route`: `straight | elbow | manual` ([OBJ-11]). `straight` and `elbow` corridors hold exactly their two ends; other counts are `invalid_corridor` ([OPS-10u]). `manual` keeps today's hand-placed middle points. The elbow path is computed by each client on every render and never stored ([UI-17]): each end leaves for one grid period along its wall's outward normal, snapped to the nearest axis, a Free end takes the axis on which the other end lies farther away ([UI-17b]), and the stubs join as an L when perpendicular or a Z with its middle halfway between the stub ends when parallel ([UI-17c]). Dragging with the corridor tool creates an `elbow`; clicks and Esc still draw `manual` ([UI-16], [UI-16b]). The popover's route picker switches routes, and leaving `manual` drops the middle points ([UI-18], [UI-18b]). The render list exposes the drawn `path` so tests can check it ([UI-13]).

## Alternatives

- **Store the elbow path's points.** Stale as soon as an attached room or door moves, and every room move would need corridor ops, contradicting [CORR-3b].
- **Compute the path on the server.** The server has no rendering need for it, and it would have to ship geometry on every room move.
- **Make `route` optional, absent meaning `manual`.** Friendlier to old stored chambers, but [OBJ-1c] requires every prop on `add`, and an absent field would be a second way to say `manual`.

## Consequences

The path rule lives only in the client, so it is not part of [ARCH-8]'s server/client agreement and can change without a server release; scenarios pin only well-behaved cases. Stored corridors without `route` fail validation on their next update; chambers are not yet in production use, so no migration is planned. Cases the rule handles awkwardly, such as parallel stubs facing the same way, may need a later refinement.
