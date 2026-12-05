import { describe, expect, it } from "vitest";

import { changedIds, createHistory, inverseOps, recordOf, recordsOf } from "../src/domain/history";
import { applyOpEvent, applySnapshot, createModel, newNote } from "../src/domain/model";
import type { BatchedOp, Effect, ObjectOpDraft, Op, OpDraft, SubmittedOp } from "../src/domain/wire";
import { line, note, objectsOf, opEvent, room } from "./domain-fixtures";

const nextTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

// An op as the server applies it: each `add` given the next `z` when it has none.
function asApplied(op: SubmittedOp, model: ReturnType<typeof createModel>): Op {
  let top = Math.max(0, ...[...model.objects.values()].map((object) => object.z));
  const withZ = (inner: ObjectOpDraft): BatchedOp => (inner.type === "add" ? ({ ...inner, object: { z: ++top, ...inner.object } } as BatchedOp) : inner);

  if (op.type === "batch") {
    return { ...op, ops: op.ops.map(withZ) };
  }

  return (op.type === "add" ? { ...withZ(op), op_id: op.op_id } : op) as Op;
}

function board(...objects: Parameters<typeof applySnapshot>[1]["objects"]) {
  const model = createModel();
  applySnapshot(model, { client_id: "me", meta: { name: "", skull: false }, seq: 0, objects, peers: [] });

  const sent: SubmittedOp[] = [];
  const counts = { changes: 0, discarded: 0 };
  let serial = 0;

  const history = createHistory({
    send: (op) => {
      const submitted = { op_id: `undo-${serial++}`, ...op } as SubmittedOp;
      sent.push(submitted);
      return submitted.op_id;
    },
    onChange: () => counts.changes++,
    onDiscarded: () => counts.discarded++,
    limit: 3,
  });

  function applied(op: Op, effects: Effect[] = [], clientId = "me"): void {
    const event = opEvent(model.seq + 1, op, effects, clientId);
    history.observe(event, model.objects);
    applyOpEvent(model, event);
  }

  // The echo of an op this seat sent, then its settling.
  function echo(op: SubmittedOp, effects: Effect[] = []): void {
    applied(asApplied(op, model), effects);
    history.settled(op, { refusal: null, unsent: false });
  }

  // A user action of several ops, each echoed after the action's task ends.
  async function act(...drafts: OpDraft[]): Promise<void> {
    const ops = drafts.map((draft) => ({ op_id: `act-${serial++}`, ...draft }) as SubmittedOp);
    for (const op of ops) {
      history.action(op.op_id);
    }

    await nextTask();
    for (const op of ops) {
      echo(op);
    }
  }

  // A user action sent as one batch of several ops, echoed after the action's task ends ([SYNC-12]).
  async function actBatch(...drafts: ObjectOpDraft[]): Promise<void> {
    const op = { op_id: `act-${serial++}`, type: "batch", ops: drafts } as SubmittedOp;
    history.action(op.op_id);

    await nextTask();
    echo(op);
  }

  // Echoes every undo or redo op as it is sent, until the replay is over.
  function replayAll(): void {
    while (sent.length > 0) {
      echo(sent.shift()!);
    }
  }

  function fromOther(op: Op, effects: Effect[] = []): void {
    applied(op, effects, "other");
  }

  return { model, history, sent, counts, act, actBatch, echo, replayAll, fromOther };
}

describe("undo and redo", () => {
  it("records an echoed action as one step and undoes an add by deleting", async () => {
    const { history, sent, act } = board();
    await act({ type: "add", object: newNote("n", 0, 0) });

    expect(history.undoDepth()).toBe(1);

    history.undo();
    expect(sent).toEqual([{ op_id: "undo-1", type: "delete", id: "n" }]);
  });

  it("redoes an undone add with the object as it was", async () => {
    const { history, sent, model, act, replayAll } = board();
    await act({ type: "add", object: newNote("n", 0, 0) });
    history.undo();
    replayAll();

    expect(model.objects.has("n")).toBe(false);
    expect([history.undoDepth(), history.redoDepth()]).toEqual([0, 1]);

    history.redo();
    expect(sent[0]).toMatchObject({ type: "add", object: { ...newNote("n", 0, 0), z: 1 } });
    replayAll();
    expect([history.undoDepth(), history.redoDepth()]).toEqual([1, 0]);
  });

  it("restores the patched fields of an update", async () => {
    const { history, sent, act } = board(note("n", 10, 20));
    await act({ type: "update", id: "n", kind: "note", patch: { x: 50, y: 60 } });
    history.undo();

    expect(sent[0]).toMatchObject({ type: "update", id: "n", kind: "note", patch: { x: 10, y: 20 } });
  });

  it("restores a delete with its children and line ends", async () => {
    const { history, sent, act, echo } = board(room("r", 100, 100, 200, 200), note("n", 10, 10, { parent: "r" }), line("l", 0, 0, [{ dx: 0, dy: 0 }, { object: "r" }]));

    const deletion = { op_id: "act-x", type: "delete", id: "r" } as const;
    history.action(deletion.op_id);
    await nextTask();
    echo(deletion, [
      { id: "n", patch: { parent: "", x: 110, y: 110 } },
      { id: "l", points: [{ dx: 0, dy: 0 }, { dx: 200, dy: 200 }] },
    ]);

    history.undo();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      type: "batch",
      ops: [
        { type: "add", object: room("r", 100, 100, 200, 200) },
        { type: "update", id: "n", kind: "note", patch: { parent: "r", x: 10, y: 10 } },
        { type: "update", id: "l", kind: "line", patch: { props: { points: [{ dx: 0, dy: 0 }, { object: "r" }] } } },
      ],
    });
  });

  it("restores a freed line with all its props", async () => {
    const plain = line("l", 0, 0, [{ dx: 0, dy: 0 }, { object: "n" }]);
    const labelled = { ...plain, props: { ...plain.props, label: "North road" } };
    const { history, sent, echo } = board(note("n", 10, 10), labelled);

    const deletion = { op_id: "act-x", type: "delete", id: "n" } as const;
    history.action(deletion.op_id);
    await nextTask();
    echo(deletion, [{ id: "l", points: [{ dx: 0, dy: 0 }, { dx: 25, dy: 30 }] }]);

    history.undo();
    expect(sent[0]).toMatchObject({ type: "batch", ops: [{ type: "add", object: note("n", 10, 10) }, { type: "update", id: "l", kind: "line", patch: { props: labelled.props } }] });
  });

  it("sends a step's inverses in reverse as one batch", async () => {
    const { history, sent, act } = board(note("a", 0, 0), note("b", 0, 0));
    await act({ type: "update", id: "a", kind: "note", patch: { x: 1 } }, { type: "update", id: "b", kind: "note", patch: { x: 2 } });

    expect(history.undoDepth()).toBe(1);

    history.undo();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: "batch", ops: [{ id: "b", patch: { x: 0 } }, { id: "a", patch: { x: 0 } }] });
  });

  it("undoes a batch step by one batch of its inverses in reverse", async () => {
    const { history, sent, model, actBatch, replayAll } = board(note("a", 0, 0), note("b", 0, 0));
    await actBatch({ type: "update", id: "a", kind: "note", patch: { x: 1 } }, { type: "update", id: "b", kind: "note", patch: { x: 2 } });

    expect(history.undoDepth()).toBe(1);

    history.undo();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: "batch", ops: [{ id: "b", patch: { x: 0 } }, { id: "a", patch: { x: 0 } }] });

    replayAll();
    expect([model.objects.get("a")?.x, model.objects.get("b")?.x]).toEqual([0, 0]);
    expect([history.undoDepth(), history.redoDepth()]).toEqual([0, 1]);
  });

  it("redoes in the original order", async () => {
    const { history, sent, actBatch, replayAll } = board(note("a", 0, 0), note("b", 0, 0));
    await actBatch({ type: "update", id: "a", kind: "note", patch: { x: 1 } }, { type: "update", id: "b", kind: "note", patch: { x: 2 } });
    history.undo();
    replayAll();

    history.redo();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: "batch", ops: [{ id: "a", patch: { x: 1 } }, { id: "b", patch: { x: 2 } }] });
  });

  it("sends the inverse of a step of one op plain", async () => {
    const { history, sent, act } = board(note("a", 0, 0));
    await act({ type: "update", id: "a", kind: "note", patch: { x: 1 } });
    history.undo();

    expect(sent).toEqual([{ op_id: "undo-1", type: "update", id: "a", kind: "note", patch: { x: 0 } }]);
  });

  it("restores a bulk delete of a room and its child with the child inside", async () => {
    const { history, sent, model, echo, replayAll } = board(room("r", 100, 100, 200, 200), note("n", 10, 10, { parent: "r" }));

    const deletion = { op_id: "act-x", type: "batch", ops: [{ type: "delete", id: "r", effects: [{ id: "n", patch: { parent: "", x: 110, y: 110 } }] }, { type: "delete", id: "n" }] };
    history.action(deletion.op_id);
    await nextTask();
    echo(deletion as unknown as SubmittedOp);
    expect(model.objects.size).toBe(0);

    history.undo();
    expect(sent[0]).toMatchObject({
      type: "batch",
      ops: [
        { type: "add", object: { id: "n", parent: "", x: 110, y: 110 } },
        { type: "add", object: { id: "r" } },
        { type: "update", id: "n", patch: { parent: "r", x: 10, y: 10 } },
      ],
    });

    replayAll();
    expect(model.objects.get("n")).toMatchObject({ parent: "r", x: 10, y: 10 });
  });

  it("waits for the step under way before another undo", async () => {
    const { history, sent, act } = board(note("a", 0, 0));
    await act({ type: "update", id: "a", kind: "note", patch: { x: 1 } });
    await act({ type: "update", id: "a", kind: "note", patch: { x: 2 } });

    history.undo();
    history.undo();

    expect(sent).toHaveLength(1);
  });

  it("empties the redo list on a new action", async () => {
    const { history, act, replayAll } = board(note("a", 0, 0));
    await act({ type: "update", id: "a", kind: "note", patch: { x: 1 } });
    history.undo();
    replayAll();
    expect(history.redoDepth()).toBe(1);

    await act({ type: "update", id: "a", kind: "note", patch: { x: 5 } });
    expect(history.redoDepth()).toBe(0);
  });

  it("keeps only the latest steps up to its limit", async () => {
    const { history, act } = board(note("a", 0, 0));
    for (let x = 1; x <= 5; x++) {
      await act({ type: "update", id: "a", kind: "note", patch: { x } });
    }

    expect(history.undoDepth()).toBe(3);
  });

  it("never records an action whose op was refused", async () => {
    const { history } = board(note("a", 0, 0));
    history.action("act-refused");
    await nextTask();
    history.settled({ op_id: "act-refused" }, { refusal: "invalid_size", unsent: false });

    expect(history.undoDepth()).toBe(0);
  });
});

describe("superseded steps", () => {
  it("discards a step someone else has touched since, sending nothing", async () => {
    const { history, sent, counts, act, fromOther } = board(note("a", 0, 0));
    await act({ type: "update", id: "a", kind: "note", patch: { x: 1 } });
    fromOther({ op_id: "theirs", type: "update", id: "a", kind: "note", patch: { y: 9 } });

    history.undo();

    expect(sent).toEqual([]);
    expect(counts.discarded).toBe(1);
    expect(history.undoDepth()).toBe(0);
  });

  it("counts the effects of someone else's op", async () => {
    const { history, sent, act, fromOther } = board(room("r", 0, 0, 100, 100), note("a", 0, 0, { parent: "r" }));
    await act({ type: "update", id: "a", kind: "note", patch: { x: 1 } });
    fromOther({ op_id: "theirs", type: "delete", id: "r" }, [{ id: "a", patch: { parent: "", x: 1, y: 0 } }]);

    history.undo();

    expect(sent).toEqual([]);
  });

  it("keeps a step undoable when someone else touches other objects", async () => {
    const { history, sent, act, fromOther } = board(note("a", 0, 0), note("b", 0, 0));
    await act({ type: "update", id: "a", kind: "note", patch: { x: 1 } });
    fromOther({ op_id: "theirs", type: "update", id: "b", kind: "note", patch: { x: 9 } });

    history.undo();

    expect(sent).toHaveLength(1);
  });

  it("supersedes a redo step by the same rule", async () => {
    const { history, sent, counts, act, replayAll, fromOther } = board(note("a", 0, 0));
    await act({ type: "update", id: "a", kind: "note", patch: { x: 1 } });
    history.undo();
    replayAll();
    fromOther({ op_id: "theirs", type: "update", id: "a", kind: "note", patch: { w: 50 } });

    history.redo();

    expect(sent).toEqual([]);
    expect(counts.discarded).toBe(1);
  });

  it("counts every op of someone else's batch and its effects", async () => {
    const { history, sent, counts, act, fromOther } = board(room("r", 0, 0, 100, 100), note("a", 0, 0, { parent: "r" }), note("b", 200, 0));
    await act({ type: "update", id: "a", kind: "note", patch: { x: 1 } });
    fromOther({
      op_id: "theirs",
      type: "batch",
      ops: [
        { type: "update", id: "b", kind: "note", patch: { x: 9 } },
        { type: "delete", id: "r", effects: [{ id: "a", patch: { parent: "", x: 1, y: 0 } }] },
      ],
    });

    history.undo();

    expect(sent).toEqual([]);
    expect(counts.discarded).toBe(1);
  });

  it("supersedes a batch step when someone else touches any of its objects", async () => {
    const { history, sent, actBatch, fromOther } = board(note("a", 0, 0), note("b", 0, 0));
    await actBatch({ type: "update", id: "a", kind: "note", patch: { x: 1 } }, { type: "update", id: "b", kind: "note", patch: { x: 2 } });
    fromOther({ op_id: "theirs", type: "update", id: "b", kind: "note", patch: { y: 9 } });

    history.undo();

    expect(sent).toEqual([]);
  });

  it("ends a replay whose op had no effect", async () => {
    const { history, sent, counts, actBatch } = board(note("a", 0, 0), note("b", 0, 0));
    await actBatch({ type: "update", id: "a", kind: "note", patch: { x: 1 } }, { type: "update", id: "b", kind: "note", patch: { x: 2 } });
    history.undo();
    history.settled(sent.shift()!, { refusal: null, unsent: false, ignored: true });

    expect(sent).toEqual([]);
    expect(counts.discarded).toBe(1);
    expect([history.undoDepth(), history.redoDepth()]).toEqual([0, 0]);
  });

  it("ends a replay whose op was refused, leaving the notice to the refusal", async () => {
    const { history, sent, counts, act } = board(note("a", 0, 0), note("b", 0, 0));
    await act({ type: "update", id: "a", kind: "note", patch: { x: 1 } }, { type: "update", id: "b", kind: "note", patch: { x: 2 } });
    history.undo();
    history.settled(sent.shift()!, { refusal: "invalid_size", unsent: false });

    expect(sent).toEqual([]);
    expect(counts.discarded).toBe(0);
    expect([history.undoDepth(), history.redoDepth()]).toEqual([0, 0]);
  });

  it("supersedes every step after a resync", async () => {
    const { history, sent, act } = board(note("a", 0, 0));
    await act({ type: "update", id: "a", kind: "note", patch: { x: 1 } });
    history.supersedeAll();
    history.undo();

    expect(sent).toEqual([]);
  });
});

describe("records", () => {
  it("records an op with its target and effects as they were", () => {
    const objects = objectsOf(room("r", 0, 0, 10, 10), note("n", 1, 1, { parent: "r" }));
    const record = recordOf({ op: { type: "delete", id: "r" }, effects: [{ id: "n", patch: { parent: "", x: 1, y: 1 } }] }, objects);

    expect(record.before).toEqual(room("r", 0, 0, 10, 10));
    expect(record.before).not.toBe(objects.get("r"));
    expect(record.effects).toEqual([{ id: "n", patch: { parent: "", x: 1, y: 1 }, before: note("n", 1, 1, { parent: "r" }) }]);
  });

  it("records an add without a target, and an unknown target as null", () => {
    expect(recordOf({ op: { type: "add", object: note("n", 0, 0) }, effects: [] }, new Map()).before).toBeNull();
    expect(recordOf({ op: { type: "update", id: "x", kind: "note", patch: {} }, effects: [] }, new Map()).before).toBeNull();
  });

  it("inverts an update to null for a field the object lacked", () => {
    const before = note("n", 0, 0);
    const { z: _z, ...withoutZ } = before;

    expect(inverseOps({ op: { type: "update", id: "n", kind: "note", patch: { z: 5, x: 1 } }, before: withoutZ as never, effects: [] })).toEqual([{ type: "update", id: "n", kind: "note", patch: { z: null, x: 0 } }]);
  });

  it("inverts nothing it cannot restore", () => {
    expect(inverseOps({ op: { type: "update", id: "n", kind: "note", patch: { x: 1 } }, before: null, effects: [] })).toEqual([]);
    expect(inverseOps({ op: { type: "delete", id: "n" }, before: null, effects: [] })).toEqual([]);
    expect(inverseOps({ op: { type: "meta", patch: { name: "x" } }, before: null, effects: [] })).toEqual([]);
  });

  it("skips effects on objects that were not there", () => {
    const before = note("n", 0, 0);

    expect(inverseOps({ op: { type: "delete", id: "n" }, before, effects: [{ id: "gone", patch: { x: 1 }, before: null }] })).toEqual([{ type: "add", object: before }]);
  });

  it("re-adds a deleted room's lines after its other children", () => {
    const hall = room("r", 0, 0, 100, 100);
    const rope = line("a", 1, 1, [{ object: "z" }, { object: "r" }], { parent: "r" });
    const scrap = note("z", 5, 5, { parent: "r" });

    expect(inverseOps({ op: { type: "delete", id: "r" }, before: hall, effects: [], deleted: ["a", "z"], deletedBefore: [rope, scrap] })).toEqual([
      { type: "add", object: hall },
      { type: "add", object: scrap },
      { type: "add", object: rope },
    ]);
  });

  it("names the objects ops changed, never for meta", () => {
    expect(
      changedIds([
        { op: { type: "add", object: note("a", 0, 0) } },
        { op: { type: "delete", id: "b" }, effects: [{ id: "c", patch: {} }] },
        { op: { type: "meta", patch: { name: "x" } } },
      ]),
    ).toEqual(["a", "b", "c"]);
  });

  it("names every object a batch changed, with each delete's effects", () => {
    const batch: Op = {
      op_id: "b",
      type: "batch",
      ops: [
        { type: "update", id: "a", kind: "note", patch: { x: 1 } },
        { type: "delete", id: "r", effects: [{ id: "c", patch: {} }] },
      ],
    };

    expect(changedIds([{ op: batch }])).toEqual(["a", "r", "c"]);
  });

  it("records each op of a batch against the objects the ops before it left", () => {
    const objects = objectsOf(room("r", 0, 0, 10, 10), note("n", 1, 1, { parent: "r" }));
    const event = opEvent(1, { op_id: "b", type: "batch", ops: [{ type: "delete", id: "r", effects: [{ id: "n", patch: { parent: "", x: 1, y: 1 } }] }, { type: "delete", id: "n" }] });
    const [first, second] = recordsOf(event, objects);

    expect(first?.before).toEqual(room("r", 0, 0, 10, 10));
    expect(first?.effects[0]?.before).toEqual(note("n", 1, 1, { parent: "r" }));
    expect(second?.before).toEqual(note("n", 1, 1, { parent: "" }));
    expect(objects.size).toBe(2);
  });
});

describe("discarded steps", () => {
  it("leaves no step for an action whose op was discarded from the outbox", async () => {
    const { history, counts, sent, act } = board(note("n", 10, 20));
    const discarded = { op_id: "act-x", type: "update", id: "n", kind: "note", patch: { x: 30 } } as SubmittedOp;

    history.action(discarded.op_id);
    await nextTask();
    history.settled(discarded, { refusal: null, unsent: false }, true);

    expect([history.undoDepth(), history.redoDepth()]).toEqual([0, 0]);
    expect(counts.discarded).toBe(0);

    await act({ type: "update", id: "n", kind: "note", patch: { x: 50 } });
    history.undo();

    expect(sent).toMatchObject([{ type: "update", id: "n", patch: { x: 10 } }]);
  });

  it("returns an undo op's source step to its list without a notice", async () => {
    const { history, counts, sent, act, replayAll } = board(note("n", 10, 20));
    await act({ type: "update", id: "n", kind: "note", patch: { x: 50 } });

    history.undo();
    replayAll();
    expect([history.undoDepth(), history.redoDepth()]).toEqual([0, 1]);

    history.redo();
    history.settled(sent.shift()!, { refusal: null, unsent: false }, true);

    expect(counts.discarded).toBe(0);
    expect([history.undoDepth(), history.redoDepth()]).toEqual([0, 1]);

    history.redo();
    expect(sent).toHaveLength(1);
  });

  it("replays while an action's op is still unanswered", async () => {
    const { history, sent, act, replayAll } = board(note("n", 10, 20));
    await act({ type: "update", id: "n", kind: "note", patch: { x: 50 } });

    history.undo();
    replayAll();

    const unanswered = { op_id: "act-open", type: "update", id: "n", kind: "note", patch: { x: 60 } } as SubmittedOp;
    history.action(unanswered.op_id);
    await nextTask();

    history.redo();
    expect(sent).toHaveLength(1);

    history.undo();
    expect(sent).toHaveLength(1);
  });

  it("keeps a returned redo step ahead of actions that land later", async () => {
    const { history, sent, act, replayAll } = board(note("n", 10, 20));
    await act({ type: "update", id: "n", kind: "note", patch: { x: 50 } });

    history.undo();
    replayAll();

    history.redo();
    const discarded = sent.shift()!;
    history.action("act-later");
    await nextTask();
    history.settled(discarded, { refusal: null, unsent: false }, true);

    const later = { op_id: "act-later", type: "update", id: "n", kind: "note", patch: { x: 60 } } as SubmittedOp;
    history.observe(opEvent(3, { ...later, op_id: later.op_id } as Op, [], "me"), objectsOf(note("n", 10, 20)));
    history.settled(later, { refusal: null, unsent: false });

    expect(history.redoDepth()).toBe(1);
  });
});
