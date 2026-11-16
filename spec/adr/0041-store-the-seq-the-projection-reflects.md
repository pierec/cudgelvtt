# 0041. Store the seq the projection reflects

- **Status:** Accepted
- **Date:** 2026-11-16

## Context

A chamber's `seq` is read back at load as `MAX(seq)` of its `ops` table. That is correct only because every flush writes the op rows and their `objects` and `meta` changes in one transaction, so the newest op row always matches the projection. Nothing on disk records the projection's seq itself.

Two planned changes break that implicit invariant. [PER-4] truncation to `op_log_retain` may leave a chamber's op log empty, and ADR 0012's full-state write after a permanent loss stores "the current seq" with nowhere to put it: if the dropped ops were the newest, `MAX(seq)` on disk is below the seq the projection reflects. Either way a restart would read back a seq that is too low and reuse seqs, which breaks [PER-3].

## Decision

- The `meta` table holds a `seq` key: the seq the stored projection reflects, as an INTEGER.
- Chamber creation inserts it with the new chamber's seq (0) in the creation transaction.
- Every flush updates it to the highest seq in the batch, in the same transaction as the batch's op rows and projection changes, so it never moves without them. It is updated, not upserted, so a database that lacks the key is never quietly repaired.
- Load reads the seq from `meta` alone and never from `ops`. `seq` is a required key like `name`, `grid_period`, `obol_hash` and `salt`.
- `MODEL_VERSION` goes from 7 to 8. `user_version` stays informational and is still not read back (ADR 0011).
- A v7 database has no `seq` key, so it fails to load and its chamber reports a storage failure. It is refused, not migrated, and the refusal is not logged; the remedy is to delete the chamber's directory ([PER-1]). The user decided this on 2026-11-16.

Refusal was chosen because databases still carry no compatibility promise (ADR 0011, `spec/vtt-plan.md`). A fallback to `MAX(seq)` would keep, forever, the derivation this record removes. A refused chamber fails at once, instead of loading fine until a later truncation makes it reuse seqs.

## Alternatives

- **Backfill on load:** when the key is missing, fall back to `MAX(seq)`, and have flushes upsert the key. Existing chambers keep working, but the loader keeps the old derivation as a permanent branch, and a chamber that is never flushed again never leaves it.
- **Backfill when the writer opens a database:** insert the key from `MAX(seq)` the first time. Every written database is fixed, but this adds a migration step to the writer, and a chamber that is only read still needs the fallback.
- **Read `user_version` and refuse or migrate by version:** this is the right foundation for a real migration policy, but it is a separate design. It is not needed here, because the missing key already identifies a v7 database.
- **Keep deriving the seq:** this has no cost today, but it makes [PER-4] and ADR 0012 unsafe to build.

## Consequences

- Chambers created before this change are lost on upgrade, and nothing in the log says why: an operator sees only failed requests for those chambers.
- [PER-4] truncation and ADR 0012's full-state write can now be built without touching how seq is loaded. The full-state write sets `seq` in its own transaction.
- An older binary reading a v8 database ignores the unknown key and keeps deriving seq, which is still correct while the op log is intact.
- The behavior is covered by Odin unit tests in `store_test.odin`, not by an acceptance scenario, so the gate does not protect it. Revisit when truncation lands, since an emptied op log then becomes reachable from outside, and when real data needs a migration policy or failed loads need logging.
