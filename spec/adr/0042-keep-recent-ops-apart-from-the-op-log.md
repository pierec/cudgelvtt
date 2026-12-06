# 0042. Keep recent ops apart from the op log

- **Status:** Accepted; the truncation by count and its slack are superseded by 0072, the recent_ops table, the incremental vacuum and the refusal of v8 databases stand
- **Date:** 2026-11-16

## Context

[PER-4] has never been built: `op_log_retain` is parsed but never read, so each chamber's `ops` table grows without limit. A chamber reused over many sessions needs bounded storage.

The op log is read for one thing besides seq, which ADR 0041 moved to `meta`. ADR 0015 rebuilds each client's recent ops for [OPS-8] from the op log when a chamber loads. As long as that holds, truncation must keep every op the rebuild could need, so the truncation rule depends on the 2-minute dedupe window. Such a rule is either unobservable within test time or a copy of the core's dedupe rule in storage. Truncation should not care about dedupe at all.

Deleting rows also does not shrink an SQLite file. Freed pages are reused, so a file stays at its high-water mark.

## Decision

- **A `recent_ops` table.** A chamber's database holds `recent_ops (seq INTEGER PRIMARY KEY, client_id TEXT NOT NULL, op_id TEXT NOT NULL, applied_at INTEGER NOT NULL)`, created with the other tables. `applied_at` is in milliseconds on the server clock. It has one row per applied op, keyed by its seq. A batch ([OPS-12]) is one op with one seq and one `op_id` ([OPS-12e]), so it takes one row, as it takes one row in `ops`.
- **Written and pruned in the flush.** Each flush inserts a row for each op it writes and deletes the rows applied more than `RECENT_OP_LIFETIME` ago, in the same transaction as the op rows, the projection and `meta.seq`. The table therefore holds about two minutes of ops. The core still keeps only each client's last 16.
- **Load reads `recent_ops`, never `ops`.** Nothing reads the op log any more; it is kept for operators. This supersedes ADR 0015's rebuild of the recent ops from the op log. Its window, its per-client cap and its memory bounds stand, and so does [OPS-8].
- **Truncation in the same flush.** The flush transaction applies [PER-4b]. With `seq` the chamber's seq and `slack = max(64, op_log_retain / 10)`, the op log is truncated once it holds an op whose seq is at most `seq − op_log_retain − slack`. Truncation deletes every op whose seq is at most `seq − op_log_retain`. The check compares `MIN(seq)` of `ops` with the seq, so it costs one primary-key lookup, not a count of rows. The slack batches the deletes, so a busy chamber does not delete and vacuum on every flush. The writer logs `op_log_truncated` ([PER-4c]) before the `chamber_flushed` line of the same write.
- **Freed space goes back to the file system.** New databases set `PRAGMA auto_vacuum = INCREMENTAL` before creating their tables. After a write that truncated commits, the writer runs `PRAGMA incremental_vacuum`. If that fails, nothing is lost, and the next truncation frees the pages.
- **`MODEL_VERSION` goes from 8 to 9.** `user_version` is still informational and is not read back (ADR 0011).
- **v8 databases are refused.** A v8 database has no `recent_ops` table, so it fails to load and its chamber reports a storage failure. It is refused, not migrated, as ADR 0041 refused v7, and the refusal is not logged. The remedy is to delete the chamber's directory ([PER-1]). The user decided this on 2026-11-16.

## Alternatives

- **Keep the newest `op_log_retain` ops plus every op younger than 2 minutes.** Truncation stays tied to dedupe, and a scenario could observe a deletion only after more than 2 minutes.
- **Keep the newest `op_log_retain` ops plus each client's last 16 within 2 minutes.** This can be observed at once, but storage would copy the core's dedupe rule and the delete query would need to scan the window.
- **A configurable window, or a clock tests can control.** Either contradicts [OPS-8] and ADR 0015, which make the window a protocol constant, and adds a product seam that exists only for tests.
- **Drop the rebuild at load.** A retry across a restart or an eviction would be applied twice, breaking [OPS-8] and [MEM-3b].
- **Truncate on every flush.** It keeps the op log exact, but a busy chamber would delete and vacuum up to ten times a second.
- **Migrate v8 files when the writer first opens them.** Existing chambers would survive, but the writer would gain a migration step with a full `VACUUM` under an exclusive lock. That conflicts with ADR 0041's choice to refuse rather than migrate while databases carry no compatibility promise.
- **Rely on page reuse without `auto_vacuum`.** This needs no format change, but files never shrink below their high-water mark.

## Consequences

- Chambers stored before this change are refused after the upgrade, and nothing in the log says why.
- The op log is write-only. Between truncations it holds up to `op_log_retain` + slack ops, and with `op_log_retain` at 0 a truncation empties it ([PER-4d]). An empty op log with a non-zero seq is now reachable in an acceptance scenario, which is what ADR 0041 asked to revisit.
- Dedupe across a restart no longer depends on `op_log_retain`.
- Odin unit tests in `server/src/store/op_log_test.odin` cover the shrinking of a file after truncation (a free-page count near zero and a smaller file), not the acceptance suite, since scenarios never read storage files.
- Revisit when real data needs a migration policy, or when failed loads need logging.
