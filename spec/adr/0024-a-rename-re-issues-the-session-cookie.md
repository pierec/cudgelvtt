# 0024. A rename re-issues the session cookie

- **Status:** Proposed
- **Date:** 2026-11-12

## Context

Spec v0.14 moves the display name from the join form to the board. A join names the member `Lost soul #N` ([CHAM-4f]), and the member renames later through `POST /c/{id}/name` ([CHAM-4g]). The signed session cookie carries the `client_id` and the display name ([CHAM-4c], ADR 0006), and it is the only place the server keeps a member's name between connections. So a rename must reach whatever a later connection reads its name from.

## Decision

`POST /c/{id}/name` validates the name ([CHAM-4e]) and re-issues the session cookie with the same `client_id` and attributes and the new name. If the member is connected, the core updates their presence entry and broadcasts a `rename` presence event to every connection of the chamber, the renamer's included ([PRES-7]), so later snapshots carry the new name ([PRES-7b]). The server keeps no member table.

A join takes the lowest N such that no connected member of the chamber is named exactly `Lost soul #N`, read from presence under the chamber lock.

## Alternatives

- **Keep names in a server-side member table and leave the cookie unchanged on rename.** This adds state that must be persisted or rebuilt, against the stateless signed session of ADR 0006, for one string the cookie already carries.
- **Number lost souls with a per-chamber counter.** Numbers would only grow and would reset on a restart or an unload anyway, since presence is in memory ([PRES-1]). The lowest free number keeps names short.

## Consequences

Two members joining at the same moment may both get the same `Lost soul #N`. This is harmless: names need not be unique ([CHAM-5]), and the board asks for a real name ([UI-14]). A rename by a member who is not connected changes only their cookie, and the new name appears when they connect. Each rename also refreshes the cookie's expiry, as a page visit does ([CHAM-4d]). Revisit if names ever need to outlive a cookie, for example a member list shown to a returning member on another device.
