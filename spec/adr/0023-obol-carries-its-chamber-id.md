# 0023. The obol carries its chamber id

- **Status:** Proposed
- **Date:** 2026-11-12

## Context

Spec v0.14 lets a visitor join with the obol alone ([CHAM-4]) and pick a display name on the board instead of at the door ([CHAM-4f], [CHAM-4g]). Until now a join named the chamber in its path (`POST /c/{id}/join`) and sent a 9-character obol and a display name. With only the obol to go on, the server must find the chamber from the obol, and the cookie, which carries the display name ([CHAM-4c]), must change when the member renames.

Chambers created before v0.14 store a salted SHA-256 hash of a 9-character obol (ADR 0005). They must stay joinable.

## Decision

The obol is `{chamber id}-{secret}` ([CHAM-3]), for example `7K3Q9Z2W-QF4M8XR2T`. The secret is the same 9 characters from the code alphabet as the old obol. Only the secret is hashed and persisted, exactly as ADR 0005 describes, so the storage format does not change. The obol of a pre-v0.14 chamber is its id, a hyphen, and the old obol.

The server normalizes a submitted obol by uppercasing it and removing hyphens and whitespace ([CHAM-3e], [CHAM-3f]). It must then be 17 characters from the alphabet: the first 8 are the chamber id and the last 9 are the secret. The core parses the obol, loads the chamber through the usual residency path, and checks the secret against the stored hash. A malformed obol, an unknown chamber, and a wrong secret all get 403 `invalid_obol`, never 404, so `POST /join` does not reveal which chambers exist.

Joining moves to `POST /join` with `{obol}` and answers `{id, client_id, name, url}`. `POST /c/{id}/join` is removed. A join names the member `Lost soul #N`, the lowest number not held by a connected member. `POST /c/{id}/name` takes `{name}`, updates the member's presence entry, broadcasts a `rename` presence event, and re-issues the session cookie (ADR 0006) with the same `client_id` and attributes and the new name. The signed cookie stays the only record of a member's name, and the server keeps no member table.

## Alternatives

- **Derive the chamber id from the secret**, for example from a hash of it. Then nothing extra would need typing. But the id is public: it is in the share URL and the cookie path. Anyone holding it could test candidate secrets offline against the derivation and recover the obol without asking the server. A random id that is independent of the secret leaks nothing about it.
- **Hash the whole obol, id included.** This adds no entropy, since the id is public, and it would invalidate every stored hash, locking members out of existing chambers.
- **Keep the id in the path (`POST /c/{id}/join`).** This contradicts [CHAM-4]: a visitor on the landing page has only the obol, and [CHAM-2c] is withdrawn.
- **Keep the name in a server-side member table and leave the cookie unchanged on rename.** This adds state that must be persisted or rebuilt, against the stateless signed session of ADR 0006, for one string the cookie already carries.

## Consequences

The obol is longer to read aloud, and separators are ignored, so it can be regrouped freely. Existing chambers keep working without migration. The secret's entropy, and so the offline cost in ADR 0005, is unchanged.

Two members joining at the same moment may both be offered the same `Lost soul #N`. This is harmless, because names need not be unique ([CHAM-5]) and the board asks for a real name. A rename by a member who is not connected changes only their cookie, and the new name appears when they connect. Revisit if obol rotation arrives, since it would replace only the secret part.
