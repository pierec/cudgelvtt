# 0017. Unload a chamber only after its ops are written

- **Status:** Accepted; the behind mark lasting for the process lifetime is superseded by 0078, the rest stands
- **Date:** 2026-11-10

## Context

[MEM-3] unloads a chamber with no subscribers for `idle_unload_seconds`, and [MEM-4] evicts least recently used idle chambers when the server holds more than `max_loaded_chambers` or `max_loaded_bytes`. [MEM-3b] requires a reload to return identical state, and [PER-2b] requires acknowledged ops to survive a crash. The writer thread holds ops in memory until it commits them (ADR 0004), so a chamber dropped before that would reload stale state, and a crash after `event=chamber_unloaded` would lose ops.

Once chambers unload, a read-only load (`load_chamber`, `load_applied_ops`, `load_objects`, ADR 0007, ADR 0015) can meet the writer's last flush of the same chamber and fail with `SQLITE_BUSY` or `SQLITE_BUSY_RECOVERY`. A busy timeout would stall the event loop.

The plan proposes a per-chamber arena and estimates a chamber's bytes as the sum of its applied op payload sizes.

## Decision

The core decides when a chamber leaves memory; the web adapter only drives it. A timer on the event loop calls `core.sweep_chambers` every 250 ms. The core reads the time through an injected clock and reports `loaded`, `unloaded`, and `evicted` through an injected reporter, which the web adapter logs as `event=chamber_<change> id=<chamber id>` ([MEM-3c]).

Each loaded chamber records when it was last used. Loading it, finding it, subscribing, and unsubscribing all count as use. A sweep:

1. Marks for unloading each chamber with no subscribers that has gone unused for `idle_unload_seconds`.
2. While the chambers not already departing exceed either limit, marks the least recently used chamber with no subscribers for eviction. A chamber with subscribers is never marked ([MEM-4b]).
3. Unloads every marked chamber whose ops storage has written, and logs the change.

Marking a chamber requests a flush. Any use of a marked chamber clears the mark, so a request during the drain cancels the unload.

`Storage_Port` gains `has_unwritten_ops(chamber_id)`. The writer answers it under its mutex. A chamber has unwritten ops while any of them sits in the queue, or in the batch the writer thread has taken, until that batch is written. The writer closes its connection before the batch settles. A chamber whose batch the writer reports lost is behind storage (ADR 0012), so it keeps counting as unwritten. Only ADR 0012's full-state write may clear that mark, and until it is built the mark lasts for the process lifetime.

That ordering removes the load race by construction. A chamber is either loaded, so every route answers from memory and makes no storage read, or it has left memory after the writer settled its ops and closed its database. A load therefore never runs concurrently with a write to the same chamber, and no busy timeout or retry is needed on the event loop.

`ensure_chamber_loaded` takes a chamber id, and on a miss it reads the stored record itself. A load therefore never starts from a `Stored_Chamber` a request read earlier, whose seq and meta may predate ops that settled since. `POST /c/{id}/ops` resolves the chamber by id after its body has been read, not before. That way, an unload while the body is in flight cannot leave the request holding a freed chamber or rebuild the chamber from a stale record.

A chamber's estimated bytes are the bytes of the state it holds, not of the ops it has applied. That means each object at 256 bytes plus its strings, doors, and corridor points, and each remembered op identity at 64 bytes plus its key. The core keeps the sum up to date as objects are placed or dropped and as the [OPS-8] window remembers or forgets ops. Unloading frees the chamber's memory piece by piece through the chambers' allocator. There is no per-chamber arena.

## Alternatives

- **Unload at once and let the writer catch up.** Simpler, but a reload before the flush reads stale state, which breaks [MEM-3b], and the log line would precede durability, which breaks [PER-2b].
- **Retry a busy load off the event loop.** This needs a load thread and a pending-request queue, and it still serves a stale read if the load wins the race. Waiting for the drain avoids the race entirely.
- **A busy timeout on read-only opens.** This stalls every stream on the loop for as long as the writer holds the lock.
- **Sum of applied op payload sizes, as planned.** An unload and reload resets the sum, so it measures history rather than what is held. It also ignores the [OPS-8] window, which can dominate a chamber's memory.
- **A per-chamber virtual arena.** Freeing is O(1) and cannot leak, but every allocation path in the core would have to switch allocators. Explicit freeing is enough for now, and a later change can add the arena without changing this mechanism.

## Consequences

`event=chamber_unloaded` and `event=chamber_evicted` mean all of the chamber's acknowledged ops are on disk, so a crash after either loses nothing ([PER-2b]).

A chamber whose writes keep failing transiently never leaves memory either. That is deliberate, but it can hold the server over its limits until storage recovers.

A chamber that lost ops to a permanent failure never leaves memory, by idle unload or by eviction, because storage is behind it and a reload would roll its state back ([MEM-3b], ADR 0012). It is marked to depart once, which requests one flush, and later sweeps only ask the writer about it again. Departing chambers do not count against the limits, so a stuck chamber does not force other evictions, but it keeps its memory until ADR 0012's full-state write lands and clears the mark, or until the process restarts.

Counting the [OPS-8] window toward `max_loaded_bytes` makes chambers with a large window the first idle ones evicted. It does not bound the window of a chamber with subscribers, so the open dedupe-memory defect in `spec/vtt-defects.md` is unaffected.

An `events` or `ops` request for a chamber not in memory now reads its stored record twice. `find_chamber` reads it once when the headers arrive, and the load reads it again. That costs one more short read per miss, on a path that already reads the op window and the objects.

The sweep scans every loaded chamber, at most `max_loaded_chambers` plus whatever loaded since the last sweep, four times a second. Each scan takes the writer's mutex once per departing chamber. Revisit this if `max_loaded_chambers` grows by orders of magnitude.
