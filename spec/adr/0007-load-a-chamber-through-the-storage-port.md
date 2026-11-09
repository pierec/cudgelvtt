# 0007. Load a chamber by canonical id through the storage port

- **Status:** Proposed
- **Date:** 2026-11-09

## Context

Joining must check an obol against the persisted salted hash, so the storage port needs its first read. [ARCH-3] names `authenticate(id, obol)`, and [ARCH-6] requires a narrow port owned by the core. Request paths carry the id, and the id becomes a directory name in the store, so an unchecked id would be a path traversal. [CHAM-6c] also requires 404 `unknown_chamber` on every `/c/{id}` route, even when the rest of the request is invalid.

## Decision

`Storage_Port` gains `load_chamber(id, allocator) -> (Stored_Chamber, Chamber_Load)`, where `Chamber_Load` is `loaded`, `unknown`, or `failed`.

`core.find_chamber` uppercases the id using ASCII rules and checks its length and alphabet before calling the port. A malformed id is `unknown` and never reaches the store.

A chamber exists if its directory exists ([PER-1]). A directory whose database is missing or incomplete is `failed`, not `unknown`, and a load never creates a file.

Routes resolve the chamber before reading the body, so an unknown chamber is 404 whatever the body holds. [ARCH-3]'s `authenticate` therefore takes the resolved chamber instead of an id, which avoids a second read.

Joining reads the database on each request, because no in-memory chamber exists yet.

## Alternatives

- **`load_obol_hash(id)` returning only the credentials.** Narrower today, but [PER-1] reload and [SYNC-2] snapshots need name and grid period from the same read.
- **Validate the id in the web adapter.** Spreads a domain rule outside the core, and leaves any other adapter unprotected.
- **Validate the id in the store.** Keeps the file concern local, but the core would pass unchecked input across its own port.

## Consequences

The loaded-chamber work of M2 (ADR 0004) can keep this port operation for loading on demand, and join should then read the in-memory chamber instead of the database. Revisit `authenticate`'s signature at that point.

Each join costs one SQLite open and one short read on the event loop, which is acceptable at join frequency.
