# 0072. Bound a chamber's op log by its bytes

- **Status:** Proposed
- **Date:** 2026-12-06

## Context

ADR 0042 truncates a chamber's op log to its newest `op_log_retain` seqs, 100000 by default, plus a slack ([PER-4b]). A count bounds rows, not disk. A stored row is not the op body. It holds the op with its effects and deleted ids, and a `batch` or `revert` holds every op it applied, so a revert that undoes a delete holds every object it puts back. At the default count, 256 KiB note edits fill about 25 GiB per chamber. Undo and redo of a large room delete write rows the size of the chamber's state, up to about 16 MiB ([MEM-1h]), which reaches about 1.5 TiB. A full disk stops persistence for every chamber, which is why ADR 0067 left this open.

Nothing reads the op log. Load reads `meta`, where the seq lives (ADR 0041), the objects and `recent_ops` (ADR 0042), and revert records live only in memory (ADR 0070). The only query on `ops` is the `MIN(seq)` check that starts a truncation. Bytes can therefore replace the count with no client-visible effect.

The local chambers' 2450 ops average 282 bytes of payload. Rows are 85 bytes to about 16 MiB. SQLite stores about 80 bytes per row besides the payload, so a payload-only measure would let small rows take twice the budget.

## Decision

- **One byte budget.** `op_log_retain_bytes`, default 64 MiB, replaces `op_log_retain` ([PER-4], [CONF-3]). An op's bytes are the stored bytes of each field [PER-2] records: op_id, client_id, type and payload, with seq and timestamp at 8 bytes each ([PER-4e]). The type counts the bytes of the name stored for it, such as `add` (3) or `batch` (5). A write that leaves more than the budget plus `max(65536, ⌊budget / 10⌋)` removes the oldest ops, in the same transaction, until the rest fit ([PER-4f]). The rule is strict. An op larger than the budget is applied and broadcast, never refused ([PER-4g]), and the truncation it starts removes it. A budget of 0 keeps none ([PER-4d]).
- **The old key is withdrawn, not refused.** `op_log_retain` stays in [CONF-3] with "In effect when: never". It is still checked as a count, has no effect, and gets the existing `config_key_without_effect` warning, whether it is set in the file or through `VTT_`. The example config sets it as a live line and the README tells operators to copy that file. Reusing the key in bytes would silently turn those configs into a 98 KiB budget, and refusing it would stop them at startup.
- **Each row stores its bytes.** `ops` gains a `size INTEGER` column, written at insert with the op's bytes. The writer adds up the lengths of the strings it already holds, so no SQL function measures anything. The column is nullable so that an older build can still insert after a downgrade. Its own bytes do not count; [PER-2] does not record it.
- **A running total in `meta`.** `meta.op_log_bytes` holds the sum of `size` over the op log. `meta.op_log_bytes_seq` holds the seq that sum reflects. Both are written in the flush transaction with `meta.seq`. The trigger compares the total with the budget, which costs nothing per write. A truncation reads `seq, size` from the oldest rows until the rest fit, deletes through that seq, and subtracts what it removed. It never measures fields again. `SUM(size)` on every write would read every row. Because `size` is the last column, it would also follow the overflow pages of every large row: up to the whole op log, 64 MiB at the default, on up to ten flushes a second.
- **Recount.** A write that finds no total, or a total whose seq is not `meta.seq`, recounts in its transaction. The second case means an older build wrote since. A recount takes each row's `size`, or for a row without one its [PER-4e] bytes measured once with `octet_length` (SQLite 3.43 and later; the vendored build is 3.54.1). It walks newest first and deletes the oldest rows that [PER-4f] would remove. It then stores the measure in the remaining rows that have none, and writes the total and its seq. Deleting before filling keeps an oversized old op log from being rewritten in full on a disk that may already be short of space.
- **Migration in place.** New databases create `ops` with `size` and record `MODEL_VERSION` 10. A write that finds `PRAGMA user_version` below 10 first runs `ALTER TABLE ops ADD COLUMN size INTEGER`, which only edits the schema. It then recounts and sets `user_version` to 10, all in one transaction. ADR 0011 left `user_version` in place for this, and this is the first time anything reads it back. v9 databases are migrated, not refused, since 1.0 has shipped and a refusal loses an operator's boards. v8 databases have no `recent_ops`, so they still fail to load, as ADR 0042 decided, and never reach a write.
- **This supersedes ADR 0042's truncation by count and its slack.** Its `recent_ops` table, the incremental vacuum after a truncation, and the refusal of v8 databases stand.

## Alternatives

- **Keep the count beside the bytes, or rename it `op_log_retain_count`.** Two settings and two triggers protect nothing that the bytes do not.
- **Lower the `op_log_retain` default.** Rows range from 85 bytes to 16 MiB, so no count gives a predictable size. Bounding 64 MiB would need a count of 256 against 256 KiB edits and 4 against revert rows.
- **Reuse `op_log_retain` in bytes, or refuse it.** Reuse silently shrinks copied configs to about 350 ops. Refusal stops every server that copied the example config, which under SemVer forces 2.0.0.
- **Count only the payload.** It is simpler to state, but small rows take twice what is counted, about 150 MB at the default.
- **A fixed allowance per op.** It is about as accurate as counting the fields, but adds a hidden constant that operators end up configuring against.
- **SQLite's page usage or the file size.** `dbstat` needs a build flag and reads every page on each check. The file size also counts the objects table and free pages. Neither can pick the rows to cut without a per-row measure, and neither gives counts that scenarios can predict.
- **Measure fields again at each truncation instead of storing `size`.** No schema change, but every truncation and every recount would measure the same rows again.
- **`SUM(size)` instead of a stored total.** It is simpler and never stale, but costs a full read of the op log per write. An index on `(seq, size)` would shrink that read but not make it constant, and costs disk on every insert.
- **Always keep the newest op, or truncate without slack.** Keeping the newest op lets one row set the bound instead of the budget. Truncating without slack deletes and vacuums on every flush once the budget is reached, which ADR 0042 rejected.

## Consequences

- A chamber's op log is bounded whatever its ops weigh. Measured on SQLite's own pages, ordinary rows take about 3% more than they count and rows of 1 to 10 KB up to 27% more, because they do not pack evenly into 4 KiB pages. At the default that is about 76 MB per chamber for ordinary rows and at most about 94 MB. Images, at 500 MiB per chamber ([MEM-1d]), and the objects table come on top, so disk across the server is still bounded only by the number of chambers.
- Ordinary chambers keep more history than before, about 186k ops at the default. Chambers with large ops keep less. Rows are no longer capped by count: about 770k at most at the default.
- The first write to each existing chamber after the upgrade recounts its op log once and may delete much of it, which can delay other chambers' writes once. A downgrade still runs, and the next upgrade recounts.
- Which fields count, and the 8-byte integers, are covered by Odin unit tests in `server/src/store/op_log_test.odin`, together with the recount and the stale-total check; the migration has its own in `server/src/store/migrate_test.odin`. Scenarios observe removal counts through the `op_log_truncated` log line, which keeps its `count` field, and cannot tell individual fields apart.
- A scenario that sets `op_log_retain` runs on the defaults with only a warning in the log.
- Revisit if operators need the old key's history back, if the recount on upgrade proves too slow for large op logs, or when a major release can drop the withdrawn key.
