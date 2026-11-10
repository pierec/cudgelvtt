# 0007. Load a chamber by canonical id through the storage port

- **Status:** Proposed
- **Date:** 2026-11-09

## Context

Joining must check an obol against the persisted salted hash, so the storage port needs its first read. [ARCH-3] names `authenticate(id, obol)`, and [ARCH-6] requires a narrow port owned by the core. Request paths carry the id, and the id becomes a directory name in the store, so an unchecked id would be a path traversal. [CHAM-6c] also requires 404 `unknown_chamber` on every `/c/{id}` route, even when the rest of the request is invalid.

## Decision

`Storage_Port` gains `load_chamber(id, allocator) -> (Stored_Chamber, Chamber_Load)`, where `Chamber_Load` is `loaded`, `unknown`, or `failed`.

`core.find_chamber` uppercases the id using ASCII rules and checks its length and alphabet before calling the port. A malformed id is `unknown` and never reaches the store.

The store does not rely on that check for path safety, because the directory layout is its own detail. Before joining any name into a path, it refuses a name that is not a single plain segment: empty, `.`, `..`, or containing `/`, `\`, or NUL. That applies to chamber creation, loading, and the writer. A refused name answers `failed`, not `unknown`, because it can only arrive through a defect in the core's check, and a 404 would hide that.

A chamber exists if its directory exists ([PER-1]). A directory whose database is missing or incomplete is `failed`, not `unknown`, and a load never creates a file.

Routes resolve the chamber before reading the body, so an unknown chamber is 404 whatever the body holds. [ARCH-3]'s `authenticate` therefore takes the resolved chamber instead of an id, which avoids a second read.

Every `/c/{id}` route reads the database on each request through `resolve_chamber`, before any session check, because no in-memory chamber exists yet. That covers `GET /c/{id}`, join, `events`, `ops`, and `img`. [CHAM-6c] puts the existence check ahead of the session check, so this read is reachable without a session.

This per-request read on every route lasts only until M1's SSE and `meta` ops slice, the first slice that gives `POST /c/{id}/ops` real behavior. Until then the routes that do real work behind it are the chamber page and join, which run at human frequency, while `events`, `ops`, and `img` answer 501 after a valid session. The read does not fsync, so it does not carry the commit stalls that led to ADR 0004.

It must not reach the op path, and no exception to ADR 0004 is taken. ADR 0004 and `spec/vtt-plan.md` keep an op free of disk I/O on the event loop, and M1 needs `meta` ops through `POST /c/{id}/ops`. The loaded-chamber lookup therefore moves forward from M2 to that M1 slice, which needs in-memory chambers anyway for subscribers, the snapshot, and presence. `ops` gets real behavior only together with that lookup: `resolve_chamber` looks in the loaded chambers first and answers from memory, and touches storage only on a miss. A hit makes no storage call before the op is acknowledged. An `ops` miss loads the chamber once, as [MEM-3b] requires, so later ops are hits.

## Alternatives

- **`load_obol_hash(id)` returning only the credentials.** Narrower today, but [PER-1] reload and [SYNC-2] snapshots need name and grid period from the same read.
- **Validate the id in the web adapter.** Spreads a domain rule outside the core, and leaves any other adapter unprotected.
- **Validate the id only in the store.** Keeps the file concern local, but the core would pass unchecked input across its own port, and the id format, a domain rule, would live in an adapter.
- **Validate the id only in the core.** One check instead of two, but path safety would then depend on every present and future caller of the port applying the domain check first.

## Consequences

The loaded-chamber lookup (ADR 0004), arriving with M1's SSE and `meta` ops slice, keeps this port operation for storage access on a miss only. Join and the chamber page should then use the in-memory chamber when it is loaded instead of the database. Revisit `authenticate`'s signature at that point.

Each request to a `/c/{id}` route costs one SQLite open and one short read on the event loop. That is acceptable at join and page-load frequency, but an unauthenticated client can drive it faster.

Measured in review on tmpfs, so real disks will be slower:

- Each `GET /c/{id}` creates and unlinks `-wal` and `-shm` and makes 8 one-byte `pwrite`s, despite being a read. There is no `fsync` per request, no file descriptor leak, and memory stays flat over 20,000 requests.
- Under flood the chamber page served about 2,900 requests per second at both 8 and 32 connections (2,921 and 2,892), against about 21,100 and 17,500 for a static file.
- Another client's p99 latency during the flood was 7.2 ms against 1.9 ms at 8 connections, and 24.8 ms against 5.9 ms at 32.

Until that M1 slice lands, a flood of chamber page requests slows every other client on the event loop, and nothing limits it.

After that slice, a request for a loaded chamber makes no storage call. Storage is still read on a miss: a page visit or join to an unloaded chamber still reads through storage, so the flood cost above remains for unloaded chambers and is still reachable without a session. Revisit this if the lookup does not remove the read for hits, or if the chamber page has to withstand untrusted floods against unloaded chambers.
