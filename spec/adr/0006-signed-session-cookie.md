# 0006. Sign session cookies with HMAC-SHA256 and a per-server secret file

- **Status:** Proposed
- **Date:** 2026-11-09

## Context

[CHAM-4b] and [CHAM-4c] require a signed cookie carrying the `client_id` and the display name. The plan fixes the outline: `vtt_{chamber_id}=<client_id>.<name_b64>.<exp>.<hmac>`, with the HMAC over all fields plus the chamber id, using a server secret stored in `<data_dir>/server.secret`. It leaves open the MAC algorithm, the encodings, the signed framing, and how the secret is created. Every issued cookie depends on these, and changing them invalidates live sessions.

## Decision

The cookie value is `<client_id>.<name>.<exp>.<tag>`:

- `client_id` is 24 characters from the chamber code alphabet.
- `name` is the trimmed display name in unpadded base64url.
- `exp` is the expiry in decimal Unix seconds.
- `tag` is lowercase hex of HMAC-SHA256 over `<chamber_id>.<client_id>.<name>.<exp>`.

No field can contain `.`, so the signed string is unambiguous. The web adapter builds and signs the cookie ([ARCH-5]), and the store creates the secret, because it owns the data directory ([ARCH-6b]). `main` passes the secret from one to the other, so the core never sees it.

The secret is 32 bytes from the random source, written to a staging file with mode `0600`, synced, then renamed to `server.secret`. A secret file of any other length stops the server at startup.

Verification, when [CHAM-6] is implemented, must compare the hex tag as text with a constant-time comparison, against a tag recomputed from the received fields.

## Alternatives

- **Regenerate a secret when the file is damaged.** Starts cleanly, but silently signs everyone out and hides a damaged data directory.
- **Secret in the config file.** Puts a credential in a file that is often shared or committed, and asks the operator to generate it.
- **Base64url tag.** Shorter, but the last character of a 32-byte value carries spare bits, so a decode-then-compare verifier would accept some altered cookies. Hex has no such case.
- **Server-side session table.** Allows revocation, but adds persistent per-join state that the plan avoids.

## Consequences

Sessions survive restarts and moves of the data directory, and deleting `server.secret` signs everyone out. A session cannot be revoked before its expiry, short of rotating the secret for the whole server.

Changing the format later invalidates issued cookies, so members rejoin through [CHAM-6b]. Revisit if sessions need individual revocation.
