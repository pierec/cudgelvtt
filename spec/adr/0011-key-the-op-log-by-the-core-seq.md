# 0011. Key the op log by the core's seq, and refuse other model versions

- **Status:** Proposed
- **Date:** 2026-11-10

## Context

ADR 0009 (amended) makes the core the only authority for op identity: storage persists what it is given. The `ops` table still declared `seq INTEGER PRIMARY KEY AUTOINCREMENT`, but every insert supplies `seq` explicitly, so `AUTOINCREMENT` only maintains `sqlite_sequence` for nothing. The plan's storage mapping already says plain `INTEGER PRIMARY KEY`; its SQLite footprint section, which credited `AUTOINCREMENT` with keeping `seq` monotonic, now credits the core. ADR 0009 also says `PRAGMA user_version` goes to 2, and nothing read the version back, so a bump changed nothing a running server could notice.

## Decision

The `ops` table keys on `seq INTEGER PRIMARY KEY`, without `AUTOINCREMENT`. The model version becomes 3, superseding the "goes to 2" of ADR 0009.

Loading a chamber reads `PRAGMA user_version` and refuses any version other than the current one. The store logs `event=chamber_load_failed path=<db path> reason=model_version found=<n> expected=<n>` and answers `failed`, so the core reports a storage failure. Following the plan's v1 policy, there is no migration: dev databases are disposable.

## Alternatives

- **Bump without checking on load.** A v2 database would keep working, since an explicit `seq` behaves the same with or without `AUTOINCREMENT`, but the version number would then mean nothing, and the next incompatible change would load silently.
- **Migrate v2 in place.** Removing `AUTOINCREMENT` needs a table rebuild, which is code for databases that the plan declares disposable.
- **Keep `AUTOINCREMENT`.** Harmless, but it implies a storage-side source of `seq` that the core alone owns.

## Consequences

Chambers created by an earlier build of this branch no longer load. The page and join for such a chamber answer as a storage failure until the operator deletes its directory. Every future model change must bump `MODEL_VERSION` in `src/store/chamber_db.odin`. Revisit this when v1 ships with real data and needs a migration policy.
