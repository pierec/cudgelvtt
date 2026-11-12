# 0024. Unique names live in presence and the session cookie

- **Status:** Accepted
- **Date:** 2026-11-12

## Context

Spec v0.14 moves the display name from the join form to the board, and v0.15 makes names unique among connected members, ignoring case ([CHAM-5b]). A join names the member a lost soul ([CHAM-4f]), and the member renames later through `POST /c/{id}/name` ([CHAM-4g]). The signed session cookie carries the `client_id` and the display name ([CHAM-4c], ADR 0006), and the server keeps no member list. Uniqueness has to hold without one, including when two members join or connect at the same moment.

## Decision

Presence is the register of names in use. Every check runs under the chamber lock against the names of connected members, the checking member's own entry excluded, comparing case-folded names:

- A join draws `Lost soul #` and 4 random characters from the code alphabet, drawing again while a connected member holds the result ([CHAM-4f]).
- `POST /c/{id}/name` refuses a held name with 409 `name_taken` ([CHAM-5c]). Otherwise it re-issues the session cookie with the same `client_id` and attributes and the new name, updates the member's presence entry if connected, and broadcasts a `rename` presence event to every connection, the renamer's included ([PRES-7]).
- Connecting checks the cookie's name. If another connected member holds it, the member enters presence under a fresh lost-soul name, and the event stream's response re-issues the cookie with that name ([CHAM-5d]). The snapshot and the `join` presence event carry it.

The connect check is what makes uniqueness hold: a name chosen while the member was away, or a random draw two simultaneous joins both took, is resolved when the second of them connects.

## Alternatives

- **A stored member list per chamber (`client_id` → name).** Names would stay reserved even for members who never return, and the storage format would grow a table that must be persisted, loaded and evicted, against the stateless signed session of ADR 0006. Uniqueness among the people actually present is what a table at play needs.
- **Refuse a connection whose name is taken.** This adds a failure state the board must handle before it can show anything, where a lost-soul name lets the member in and the board's prompt ([UI-14]) asks for a new name.
- **The lowest free lost-soul number.** Two joins at the same moment could both take it, and numbers would reset on a restart anyway, since presence is in memory ([PRES-1]).

## Consequences

A member who leaves gives up their name, and may come back as a lost soul if someone took it meanwhile. A rename while not connected is checked against those connected at that moment, and checked again on connect. Each rename refreshes the cookie's expiry, as a page visit does ([CHAM-4d]). The event stream's response may now set a cookie. Revisit if names ever need to outlive a session, for example a member list shown to a returning member on another device.
