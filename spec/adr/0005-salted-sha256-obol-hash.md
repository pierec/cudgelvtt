# 0005. Store the obol as one salted SHA-256 hash

- **Status:** Proposed
- **Date:** 2026-11-09

## Context

[CHAM-3b] allows the obol to be persisted only as a salted hash, and the plan keeps `obol_hash` and `salt` in chamber meta. Neither fixes the algorithm, and every stored chamber depends on the choice once joining verifies against it.

A 9-character obol from a 31-character alphabet carries about 44.6 bits of entropy, generated from a cryptographic source. It is never chosen by a person, so dictionary attacks do not apply. Verification runs once per join, on the single event loop of ADR 0002; later requests are authorized by the session cookie of ADR 0006, not the obol. A deliberately slow hash would still delay every open stream during each join.

Reading a hash requires access to the data directory, and that directory already holds the whole board in plain form.

## Decision

Generate a 16-byte salt per chamber from the injected random source, and compute SHA-256 over the salt followed by the obol. The hash and salt are stored as raw blobs in the `meta` table. The core computes the hash, so the readable obol never crosses the persistence port.

Verification, when joining is implemented, must hash the canonical uppercase form so that [CHAM-3e] holds.

## Alternatives

- **PBKDF2 or Argon2id.** Raises the cost of offline guessing, but costs milliseconds or more per join on the event loop, to protect a secret that guards less than what the attacker already holds.
- **Hash in the storage adapter.** Hands the readable obol to the adapter, and puts a domain rule outside the core.

## Consequences

An attacker who copies a data directory can recover an obol offline with GPU effort, and join that chamber on a live server. Removing the chamber or rotating to a new one is the remedy, since v1 has no obol rotation.

Changing the algorithm later needs a version marker in chamber meta, or disposable databases as in the plan's v1 migration policy. Revisit if chambers start holding material more sensitive than the board itself, or if joining moves off the event loop.
