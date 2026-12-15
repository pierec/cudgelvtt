# 0078. Hand storage a chamber's full state from the core after a permanent op loss

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

ADR 0012 decided that after a permanent write failure drops a chamber's ops, the chamber's next write stores its whole in-memory state, meaning meta, every object and the current seq, in one transaction that replaces the projection. It assumed the single event loop of ADR 0002: the core would hand the state over on the loop, copied into the writer's queue like ops, and the ops applied since then would be written as usual. That write was never built (`server/src/store/writer.odin`). On a permanent failure, the writer marks the chamber as behind and drops the batch. Its later batches still write their own changes and move `meta.seq`, so storage claims a seq whose projection lacks the dropped ops' changes. After a restart, objects that only the dropped ops changed are stale, objects they added are missing, and objects they deleted come back. If the dropped ops were the newest, the stored seq stays below what members saw and the restarted server hands those seqs out again ([PER-3]). The behind mark never clears, so ADR 0017 keeps the chamber in memory for the rest of the process ([MEM-3], [MEM-4]). The dropped ops' `recent_ops` rows (ADR 0042) are gone too, so a retry of one after a restart applies it twice ([PER-3b]).

Since ADR 0020 each connection runs on its own thread, and the lock order is registry, chamber, writer. The writer thread never takes a chamber lock, and a sink may never call the core. Revert records are core state that never crosses the persistence port ([ARCH-15]).

## Decision

The core keeps handing state to storage; storage never reaches into the core ([ARCH-17]).

- **The port.** `Storage_Port` gains two procedures: one that lists the chambers whose full state storage wants, and one through which the core hands a chamber's full state over. The full state is the chamber's meta, every object, its seq and each client's recent ops of [OPS-8], as `Applied_Op_Id`s ([PER-2g]). It never holds revert records, presence or the obol.
- **Who hands it over.** The core's sweep asks for the list on each pass. It does so after releasing the registry lock, then pins and locks each listed chamber in turn, clones its state while holding that chamber alone, releases it, and has the state rendered outside the lock, as a snapshot is (ADR 0021). The hand-over is not a use of the chamber: it neither touches `last_used` nor cancels a departure. A chamber that is not loaded and live is skipped.
- **The stop.** The stop handler holds the chambers as well as the store. It has storage want the full state of every chamber still behind, lets the core hand those states over, and then stops the writer, whose last pass and retries write them ([PER-2h]).
- **When storage wants one.** A chamber is wanted after a permanent failure drops its ops, whether or not members are connected ([PER-2h]). After a full state that failed permanently, it is wanted again only on these triggers, never on a timer of its own:
  - an op is appended for it;
  - any flush request reaches the writer. `request_flush` serves the whole server, so one request re-arms every chamber still waiting for its full state. That includes another chamber's last member leaving, and the one request the sweep makes when it marks a chamber to depart. ADR 0017 marks a chamber once per idle spell and later sweeps only ask the writer again, so an idle chamber re-arms once per idle spell, not on every sweep;
  - the server stops.

  Storage wants at most one queued full state per chamber.
- **Hold-back.** While a chamber is behind, the writer writes none of its ops until a full state is in the chamber's batch, so no crash finds a stored seq ahead of the stored projection ([PER-2c]).
- **The write.** One transaction:
  - It deletes and reinserts every object, and writes the meta keys and `seq`.
  - It inserts or replaces the recent-op rows from the full state and expires old ones as usual.
  - It inserts an op row for every held op in seq order. An op at or below the state's seq contributes its row only; one past it also applies its own changes on top. The writer therefore orders by seq, not by queue position.
  - It keeps the op log's byte count, its seq and [PER-4f] truncation in step.

  The op log keeps the gap where the dropped ops were.
- **Outcomes.**
  - Written: the behind mark clears, the held ops count as written, and the chamber may unload or be evicted ([MEM-3d]).
  - Transient failure: the same state is retried on the next pass.
  - Permanent failure: the state and the ops written with it are dropped, the ops are reported lost at error ([PER-2f], [PER-2i]), the mark stays, and the writer logs `event=chamber_state_write_failed` at warn with the chamber's id. A scenario waits on that line as a sync point.
  - Chamber directory removed: everything is dropped and the mark clears.
- **Counting.** Ops dropped by the first failure count as lost when they are dropped, and still do once their changes reach storage. `has_unwritten_ops` answers true while the chamber is behind. At stop, [PER-7b] counts only the ops still waiting to be written ([PER-7c]).

This supersedes ADR 0012's mechanism: the hand-over on the event loop, and writing later ops as usual before the full state lands. ADR 0012's outcome stands. It also supersedes ADR 0017's consequence that the behind mark lasts for the process lifetime. Both records' status lines are updated when this one is accepted.

## Alternatives

- **The writer carries the dropped ops' changes forward.** Each dropped op already carries its projection change (ADR 0014). The writer could merge those changes by object id and write them with the chamber's next batch. That needs no port change and no core call, and it catches up a pass sooner, at a cost that follows what the dropped ops changed rather than the chamber's size. It was recommended and rejected by the user on 2026-12-14. It trusts the stored projection as it stood before the loss, while a full state repairs whatever made storage disagree.
- **The writer pulls the state through a callback the core supplies.** Storage would take chamber locks and call into the core, which ADR 0020 forbids a sink. One busy chamber's lock would also stall every chamber's writes.
- **The thread that applies an op hands the state over when `append_op` learns the chamber is behind.** There is no sweep delay for an active chamber, but an idle chamber would still need the sweep and the stop, so it adds a second path without removing one.
- **Count the chamber's dropped ops at stop and exit non-zero.** A supervisor would see every stop that leaves storage behind memory. The user rejected it on 2026-12-14 and keeps ADR 0012's rule that mid-run losses do not change the exit status ([PER-7c]).

## Consequences

The writer never waits on a chamber lock, and it never calls the core. The registry lock is never held while a state is copied, so recovering one chamber does not keep the others from being found.

Recovery waits for the sweep. From a loss until the full state lands, up to one sweep (250 ms) plus one writer pass, the chamber's new ops are held back, so [PER-2b]'s `flush_interval_seconds` is exceeded during recovery, as it already is while transient failures retry.

Each attempt copies and renders the whole chamber, up to [MEM-1h]'s 16 MiB of objects, and holds it until written: about three times the state for a moment, which is more than a join (ADR 0021) holds. The retry rule keeps a database that keeps failing from costing a copy on every pass, but a chamber with steady traffic on such a database pays one copy per writer pass with new ops. Revisit if permanent failures turn out to recur on one chamber.

The stop handler now needs the chambers, so `main` wires both into it. A chamber whose full state cannot be written by the stop exits 0 if nothing else was queued, and storage then lacks what its dropped ops changed. The earlier error line is the only trace.

Scenarios force a permanent failure with SQLite triggers that another process installs on the chamber's database and later drops. The constraint error they raise stands in for real corruption. Three rules have no deterministic black-box check and are left to Odin unit tests, which do not count as coverage:
- The hold-back: a chamber waiting for its full state keeps its ops queued until a full state is in its batch. [PER-2c] requires it, and the SIGKILL scenario catches a missing hold-back only in most runs.
- The retry rule: after a full state fails permanently, none is handed over again until an op is appended, a flush is requested or the server stops.
- The writer's ordering by seq.
