# 0011. Key the op log by the core's seq

- **Status:** Proposed
- **Date:** 2026-11-10

## Context

ADR 0009 (amended) makes the core the only authority for op identity: storage persists what it is given. The `ops` table still declared `seq INTEGER PRIMARY KEY AUTOINCREMENT`, but every insert supplies `seq` explicitly, so `AUTOINCREMENT` only maintains `sqlite_sequence` for nothing. The plan's storage mapping already says plain `INTEGER PRIMARY KEY`; its SQLite footprint section, which credited `AUTOINCREMENT` with keeping `seq` monotonic, now credits the core.

## Decision

The `ops` table keys on `seq INTEGER PRIMARY KEY`, without `AUTOINCREMENT`.

New databases record `PRAGMA user_version` 3, superseding the "goes to 2" of ADR 0009. The value is informational: nothing reads it back. Before v1 there is no compatibility promise for databases, so a database from an earlier build is neither migrated nor refused. The user decided this on 2026-11-10.

## Alternatives

- **Refuse other versions on load.** Makes a stale dev database fail loudly instead of loading with an older schema, but adds a check and a failure path for databases that are disposable before v1.
- **Migrate in place.** Removing `AUTOINCREMENT` needs a table rebuild, which is code for databases that are disposable.
- **Keep `AUTOINCREMENT`.** Harmless, but it implies a storage-side source of `seq` that the core alone owns.

## Consequences

A database created by an earlier build keeps loading and working: an explicit `seq` behaves the same with or without `AUTOINCREMENT`. A later incompatible schema change would load such a database silently and fail in whatever way the mismatch causes, so until v1 the remedy for odd behaviour on an old chamber is to delete its directory. Revisit when v1 ships with real data and needs a migration policy; `user_version` is already in place for it.
