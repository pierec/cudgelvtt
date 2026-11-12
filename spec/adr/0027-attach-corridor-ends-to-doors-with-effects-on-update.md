# 0027. Attach corridor ends to doors, with effects on `update`

- **Status:** Superseded by 0030
- **Date:** 2026-11-12

## Context

M3c turns corridors into connectors between doors. A corridor end attached to a wall (`{room, side, t}`, [CORR-2]) stays where it was put on the wall, so moving a door leaves its corridor behind. Doors already carry a per-room number `n` that is unique within the room ([ROOM-11b]) and survives every edit of the `doors` array ([ROOM-14]), so it can name a door stably. Until now only a room `delete` carried server-computed `effects` ([ROOM-6b], [CORR-4b], ADR 0016); every other op event had an empty array ([SYNC-3]).

## Decision

An Attached point gains a second form, `{room, door: n}`, beside `{room, side, t}` ([OBJ-11]). It resolves to its door's current wall point ([CORR-7b]), so it follows the door. On drop, a door within snap distance wins over a wall ([CORR-7]). A door attachment naming a number the room lacks is rejected with `unknown_attachment_door` ([OPS-10v]); a room that is not live stays `unknown_attachment_room` ([OPS-10c]).

When a room `update` leaves no door with a number that corridor points use, the core converts those points to wall attachments at the removed door's last `side` and `t`, and puts each conversion in the event's `effects` as `{id, patch: {props}}` ([CORR-8], [CORR-8b]), exactly as a delete does. The applied event and its `ops.payload` keep the same shape as ADR 0016. On room delete, door attachments become Free like wall attachments ([CORR-4]).

## Alternatives

- **Have the client send the corridor conversions as separate ops.** Several ops for one user action, a window where other clients see corridors pointing at a missing door, and a door removal by one member racing a corridor edit by another.
- **Let a missing door resolve to nothing and draw the end loose.** Leaves dangling references in the projection that every client must handle, and the end jumps when a door with the same number is added later.
- **Name doors by a uuid instead of `n`.** More robust to renumbering, but `n` is already unique and stable, and a uuid would change the door wire shape for no present need.

## Consequences

Any room `update` that touches `doors` now scans corridors in the core, which is linear in corridors and cheap at the quota. Clients apply `effects` on `update` events as well as `delete` events. Undo of a door removal restores the door but not the door attachments; [UNDO-7c] covers only deletes, so M4 must decide whether to extend it. Revisit if doors need identity across rooms or a renumbering feature appears.
