# 0023. The obol carries its chamber id

- **Status:** Proposed
- **Date:** 2026-11-12

## Context

Spec v0.14 lets a visitor join with the obol alone ([CHAM-4]). Until now a join named the chamber in its path (`POST /c/{id}/join`) and sent a 9-character obol. With only the obol to go on, the server must find the chamber from the obol.

Chambers created before v0.14 store a salted SHA-256 hash of a 9-character obol (ADR 0005). They must stay joinable.

## Decision

The obol is `{chamber id}-{secret}` ([CHAM-3]), for example `7K3Q9Z2W-QF4M8XR2T`. The secret is the same 9 characters from the code alphabet as the old obol. Only the secret is hashed and persisted, exactly as ADR 0005 describes, so the storage format does not change. The obol of a pre-v0.14 chamber is its id, a hyphen, and the old obol.

The server normalizes a submitted obol by uppercasing it and removing hyphens and whitespace ([CHAM-3e], [CHAM-3f]). It must then be 17 characters from the alphabet: the first 8 are the chamber id and the last 9 are the secret. The core parses the obol, loads the chamber through the usual residency path, and checks the secret against the stored hash. A malformed obol, an unknown chamber, and a wrong secret all get 403 `invalid_obol`, never 404: to the visitor each is the same mistake, a bad obol. This hides nothing, since `GET /c/{id}` already answers 404 for an unknown chamber ([CHAM-6c]).

Joining moves to `POST /join` with `{obol}` and answers `{id, client_id, name, url}`. `POST /c/{id}/join` is removed. How the joined member is named is ADR 0024.

## Alternatives

- **Derive the chamber id from the secret**, for example from a hash of it. Then nothing extra would need typing. But the id is public: it is in the share URL and the cookie path. Anyone holding it could test candidate secrets offline against the derivation and recover the obol without asking the server. A random id that is independent of the secret leaks nothing about it.
- **Hash the whole obol, id included.** This adds no entropy, since the id is public, and it would invalidate every stored hash, locking members out of existing chambers.
- **Keep the id in the path (`POST /c/{id}/join`).** This contradicts [CHAM-4]: a visitor on the landing page has only the obol, and [CHAM-2c] is withdrawn.

## Consequences

The obol is longer to read aloud, and separators are ignored, so it can be regrouped freely. Existing chambers keep working without migration. The secret's entropy, and so the offline cost in ADR 0005, is unchanged. Obol rotation, a non-goal for v1, would replace only the secret and keep the id, so the format already allows it; revisit if it arrives.
