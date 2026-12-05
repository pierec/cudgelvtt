# 0070. Revert ops on the server and send a large revert as one frame

- **Status:** Proposed
- **Date:** 2026-12-05

## Context

Undo was a client feature. Each seat kept whole copies of what its steps changed and undid a step by sending the inverse ops: a delete came back as an `add` of every object it removed, plus an `update` with whole props for every line it freed ([UNDO-7c], [OPS-3b]). That inverse is one op, so the op body limit of 256 KiB ([MEM-1b]) and the 1 MiB event cap of ADR 0068 ([SYNC-9c]) applied to it. A refused undo discards its step ([UNDO-11]), and the deleted objects are then lost for good.

Measured on the release build, undo was refused at:
- about 1,050 short notes or 1,250 rooms in one selection;
- a room with about 950 children;
- 3 notes of 90,000 characters;
- 2 freed lines labelled 150,000 characters, the case ADR 0069 left open.

In the browser, deleting 1,100 notes and pressing undo answered `payload_too_large` and left both history lists empty, with the notes gone. Time and memory were not the limit: the server applies 1,000 objects in 25 to 45 ms.

Only the size of what goes over the wire was. A member who joined after the delete, or reloaded, does not hold the deleted objects, so whatever restores them must carry them to that member. The server already copies each object an op touches, before changing it, to roll back a refused batch (ADR 0038), and throws those copies away when the op commits.

## Decision

- **The `revert` op.** A new op type, `{op_id, type: "revert", seq}`, names an applied op other than a `meta`. It puts back every object that op changed, as it was just before: the op's target, or every op of a batch, every effect and every deleted id. It applies as one op with one seq ([OPS-16]). A batch cannot hold a revert ([OPS-12f]).
- **Revert records.** The core keeps the copies `touch()` already makes, as one record per applied non-meta op, holding each object as it was before ([MEM-1m]).
  - Each object, live or deleted, carries the seq of the op it reflects. An object a revert puts back reflects again the op it reflected before the reverted op ([OPS-16b]).
  - A revert is refused with `revert_superseded` when any object the named op changed no longer reflects what it reflected just after that op ([OPS-16c]). It is refused with `revert_expired` when the server holds no record of the seq ([OPS-16d]). Both are 409.
  - Otherwise the revert first puts back every object that existed before the op, then deletes each one that did not, as a `delete` would delete it at that moment ([OPS-16g]). A room it removes takes only the objects that still name it, so an object the reverted op moved into a new room stays where it was. It is validated and quota-checked once, on the state it leaves ([OPS-16e]); the object quota refuses it only when it leaves the chamber over the limit and with more objects than before.
  - A revert that would put back an object of a different `kind` is refused with `kind_mismatch` ([OPS-16h]). Only a hand-written client can delete an id and add it again with another kind in one op, and an `update` cannot change a kind.
  - Any client may revert any op ([OPS-16f]).
- **The cap.** A chamber's records are bounded by `quotas.revert_bytes`, 32 MiB by default. A record counts one fixed allowance of [MEM-1i], plus each object it holds as [MEM-1i] counts it, or as the fixed allowance plus its id when the object did not exist before ([MEM-1m]). So an add's record, which holds no earlier object, still weighs something, and the cap bounds the number of records. The oldest records are dropped first, so a record larger than the cap is never kept ([MEM-1l]).
  - Records are core state, kept only in memory, and the persistence port never carries them ([ARCH-15]). A chamber that unloads or is evicted keeps none, and neither does a restarted server ([MEM-1n]).
  - They count toward [MEM-4]'s loaded bytes, never toward [MEM-1h] ([MEM-1o]).
- **The event.** A revert's `op` event repeats the `op_id`, `type` and `seq` it was sent with, and adds `ops`, what it applied ([SYNC-3c]):
  - an `add` with the whole object for each re-added object;
  - an `update` naming the object's `kind`, with the top-level fields put back and `props` whole, for each changed object;
  - `delete`s with their own `effects` and `deleted`, as in a batch, after the adds and updates.

  The event's top-level `effects` holds `{id, points}` for each line whose ends alone were put back (ADR 0069), applied after `ops`. The op log stores one row of type `revert` whose payload is that `op` with its `effects`.
- **Large frames.** A revert's event is never refused as too large ([SYNC-9d]); every other op keeps the 1 MiB cap. A subscriber's frames stay in one ordered queue, written in pieces by its thread.
  - A frame over 1 MiB is left out of the backlog, so a member who keeps reading receives it whole. Smaller frames behind it still count ([SYNC-9e]).
  - A subscriber that has not finished writing one frame over 1 MiB when a second arrives is doomed and resyncs ([SYNC-9f]).
- **The client.** A history step holds the seq of its op and the ids it changed, with whether the revert will remove each one, for the unconfirmed marks ([UI-71h]). The client no longer holds copies of objects.
  - Undo sends a revert of the seq that last applied the step, the action's op or its latest redo, and redo a revert of the undo's seq ([UNDO-4]). After a redo both seqs would revert the same thing, but the redo's record is the newest and is dropped last. A refusal discards the step with a notice ([UNDO-11], [UNDO-14], [UNDO-18]).
  - While this seat's outbox holds a non-meta op, undo and redo do nothing ([UNDO-19]). Otherwise the server would see the seat's own pending edit as a later change and refuse the revert. While edits are paused, they show the paused notice instead ([SYNC-15]).
  - A resync keeps both lists ([UNDO-20]). The client used to mark every step superseded on a resync, since it could not know what it had missed; the server now judges each step when it is pressed.
  - A step lands, or moves between the lists, when its op's echo arrives or when a resync snapshot settles the op as applied, with the seq the server answered. A reconnect that loses an echo therefore loses no step, and undo still reverts the newest change ([UNDO-2]). Such a step knows only the ids its op names, so while its revert is unconfirmed, the objects that a delete among them released or took along are not marked.

## Alternatives

- **Split a large undo on the client** into several ops, each under the limits. This needs no server change, but it breaks the undo's atomicity, needs a large upload, and others see the restore arrive in pieces. Paced by the author's round trips, a 12 MB restore sent as 60 ops of 200 KB 50 ms apart dropped a member reading at 5 Mbit/s 6.8 s in. It only gets past the per-event cap, not the 1 MiB backlog.
- **Roll the chamber back to a seq.** This reverts everyone's later edits and contradicts "undo never overwrites another member's edit". It needs every op since that seq, and its event can be the whole board. It is a "rewind the board" feature, not Ctrl+Z.
- **Every client keeps the objects deleted since it joined, carried in the snapshot,** so a revert names ids only. The events would be tiny, but every client and every join would pay that memory all the time, for a rare undo.
- **A small revert event plus an HTTP fetch of the restored objects.** This leaves the stream rule alone, but it needs a new route and clients that hold back later events until the fetch lands. A failed fetch means a resync, and the 120 s response limit ([MEM-5e]) can cut a slow link. It moves the same bytes.
- **Keep the 1 MiB event cap for reverts.** This needs no stream change, but the limit only moves from about 1,100 to about 4,300 short notes, and above it the deleted objects are still lost.
- **Raise [MEM-1b].** One op body could carry a bigger inverse, but every op type could then hold that much in memory and in the op log, and the 1 MiB event cap still refuses the undo.
- **Ask before a delete whose undo would be too large.** This keeps the protocol, but it adds a dialog to a member's ordinary action and still cannot undo that delete.

## Consequences

- An undo is one small request of about 100 bytes, whatever it restores. It is atomic, and members see it land in one event.
- The server decides supersession, so an undo pressed while another member's edit is on its way can no longer overwrite it. A step blocked by an edit that is itself reverted becomes undoable again ([UNDO-17]).
- Supersession is judged by op, not by value. An object changed and changed back by hand still blocks the step, and "Cannot undo." arrives one round trip later than before.
- Memory: up to `quotas.revert_bytes` per loaded chamber, on top of its state. Each subscriber pins at most one large shared frame. A second large frame dooms anyone still on the first, so a chamber holds about one large frame at a time, plus the one being rendered.
- The chamber lock: a large revert is rendered under the lock, as ADR 0068 renders every event. Rendering took 257 ms for a 12 MB frame and 1.2 s for 24 MB of escaped Cyrillic, release build.
- A member on a slow link waits for a large revert's bytes but stays connected. Two large reverts in quick succession drop them, and they resync.
- An undo within a round trip of the seat's own edit does nothing, and the member presses again.
- A dropped connection no longer costs the undo history. After a server restart the kept steps hold seqs the server has no records for, and each is refused with "That is too old to undo." when pressed.
- Tabs opened before the upgrade do not know `revert` events and show a stale board until they reload.
- This amends ADR 0068's queue rule for frames over 1 MiB and leaves the rest of ADR 0068 standing. It replaces ADR 0038's "an undo of a batch step is one batch of the inverses", and keeps that ADR's atomic undo. It closes the undo refusal ADR 0069 left open.
- §UNDO no longer says the server has no notion of undo. The server reverts ops, and still knows nothing of seats, steps or redo.
- Revisit if records need to survive an unload or a restart, if members need to revert other members' changes from the board, or if 32 MiB per chamber proves too much for the hosts we target.
