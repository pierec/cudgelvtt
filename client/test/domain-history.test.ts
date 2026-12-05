import { describe, expect, it } from "vitest";

import { createHistory, reversed, sentObjects, stepObjects } from "../src/domain/history";
import { unconfirmedMarks } from "../src/domain/unconfirmed";
import type { Op, RevertOpDraft, SubmittedOp } from "../src/domain/wire";
import { note, objectsOf, opEvent } from "./domain-fixtures";

function seat() {
  const sent: (RevertOpDraft & { op_id: string })[] = [];
  let serial = 0;
  let seq = 0;

  const history = createHistory({
    send: (op) => {
      const submitted = { op_id: `revert-${serial++}`, ...op };
      sent.push(submitted);
      return submitted.op_id;
    },
    limit: 3,
  });

  // The event of `op` applying as the next seq, from this seat unless `clientId` says otherwise.
  function apply(op: Op, clientId = "me"): number {
    seq += 1;
    history.applied(opEvent(seq, op, [], clientId));

    return seq;
  }

  // A user action's op, applied.
  function act(opId = `act-${serial++}`): number {
    history.action(opId);

    return apply(moved(opId));
  }

  // The revert the last undo or redo sent, applied.
  function applyRevert(): number {
    const { op_id, seq: reverted } = sent.at(-1)!;

    return apply({ op_id, type: "revert", seq: reverted, ops: [] });
  }

  return { history, sent, apply, act, applyRevert };
}

function moved(opId: string): Op {
  return { op_id: opId, type: "update", id: "n", kind: "note", patch: { x: 1 } };
}

const placing = (opId: string): SubmittedOp => ({ op_id: opId, type: "add", object: note("n", 0, 0) });

describe("undo and redo", () => {
  it("land an applied action as a step, undone by a revert of its seq", () => {
    const { history, sent, act } = seat();
    const seq = act();

    expect(history.undoDepth()).toBe(1);

    history.undo();

    expect(sent).toEqual([{ op_id: "revert-1", type: "revert", seq }]);
    expect([history.undoDepth(), history.redoDepth()]).toEqual([0, 0]);
  });

  it("redo a revert of the undo's revert, and undo again a revert of the redo's", () => {
    const { history, sent, act, applyRevert } = seat();
    act();

    history.undo();
    const undone = applyRevert();
    expect([history.undoDepth(), history.redoDepth()]).toEqual([0, 1]);

    history.redo();
    expect(sent.at(-1)).toMatchObject({ type: "revert", seq: undone });
    const redone = applyRevert();
    expect([history.undoDepth(), history.redoDepth()]).toEqual([1, 0]);

    history.undo();
    expect(sent.at(-1)).toMatchObject({ type: "revert", seq: redone });
    expect(new Set(sent.map((op) => op.op_id)).size).toBe(3);
  });

  it("undo the latest step first", () => {
    const { history, sent, act } = seat();
    act();
    const latest = act();

    history.undo();

    expect(sent).toMatchObject([{ seq: latest }]);
  });

  it("leave no step for an action whose op settles without applying", () => {
    const { history, sent } = seat();
    history.action("refused");
    history.settled(placing("refused"), null);

    history.undo();

    expect(history.undoDepth()).toBe(0);
    expect(sent).toEqual([]);
  });

  it("discard the step of a revert that settles without applying", () => {
    const { history, sent, act } = seat();
    act();

    history.undo();
    history.settled(sent[0]!, null);

    expect([history.undoDepth(), history.redoDepth()]).toEqual([0, 0]);
  });

  it("empty the redo list once an action applies, not when it is sent", () => {
    const { history, act, apply, applyRevert } = seat();
    act();
    history.undo();
    applyRevert();

    history.action("later");
    expect(history.redoDepth()).toBe(1);

    apply(moved("later"));
    expect([history.undoDepth(), history.redoDepth()]).toEqual([1, 0]);
  });

  it("take no step from another seat's op", () => {
    const { history, apply } = seat();

    apply(moved("theirs"), "other");

    expect(history.undoDepth()).toBe(0);
  });

  it("keep only the latest steps up to the limit", () => {
    const { history, sent, act } = seat();
    for (let action = 0; action < 5; action++) {
      act();
    }

    expect(history.undoDepth()).toBe(3);

    history.undo();
    history.undo();
    history.undo();
    history.undo();

    expect(sent.map((op) => op.seq)).toEqual([5, 4, 3]);
  });

  it("tell the objects of the step an unconfirmed revert reverts, and none for any other op", () => {
    const { history, sent } = seat();
    history.action("placed");
    history.applied(opEvent(1, { op_id: "placed", type: "add", object: note("n", 0, 0) }, [], "me"));

    history.undo();

    expect(history.reverting(sent[0]!.op_id)).toEqual([{ id: "n", change: "added" }]);
    expect(history.reverting("placed")).toEqual([]);

    history.settled(sent[0]!, null);
    expect(history.reverting(sent[0]!.op_id)).toEqual([]);
  });

  it("take no second step from an op settled after its event", () => {
    const { history, act } = seat();
    const seq = act("placed");

    history.settled(placing("placed"), seq);

    expect(history.undoDepth()).toBe(1);
  });
});

describe("steps a resync snapshot settled before their event arrived", () => {
  it("land an action with the seq the server answered, its redo list emptied", () => {
    const { history, sent, act, applyRevert } = seat();
    act();
    history.undo();
    applyRevert();

    history.action("placed");
    history.settled(placing("placed"), 9);
    history.undo();

    expect(history.redoDepth()).toBe(0);
    expect(sent.at(-1)).toMatchObject({ type: "revert", seq: 9 });
  });

  it("land an undo in the redo list with the seq of its revert", () => {
    const { history, sent, act } = seat();
    act();
    history.undo();

    history.settled(sent[0]!, 7);
    history.redo();

    expect(history.undoDepth()).toBe(0);
    expect(sent.at(-1)).toMatchObject({ type: "revert", seq: 7 });
  });

  it("mark what an unconfirmed undo of an action landed this way removes", () => {
    const { history, sent } = seat();
    history.action("placed");
    history.settled(placing("placed"), 4);
    history.undo();

    const revert = sent[0]!;
    const marks = unconfirmedMarks({ objects: objectsOf(note("n", 0, 0)), previews: [], unconfirmed: [revert], held: [], reverting: (opId) => history.reverting(opId) });

    expect([...marks.deleting]).toEqual(["n"]);
  });

  it("mark what an unconfirmed redo of an undo landed this way removes, the reverse of the undone step", () => {
    const { history, sent } = seat();
    history.action("deleting");
    history.applied(opEvent(1, { op_id: "deleting", type: "delete", id: "n" }, [], "me"));
    history.undo();
    history.settled(sent[0]!, 2);
    history.redo();

    const revert = sent[1]!;
    const marks = unconfirmedMarks({ objects: objectsOf(note("n", 0, 0)), previews: [], unconfirmed: [revert], held: [], reverting: (opId) => history.reverting(opId) });

    expect(history.reverting(revert.op_id)).toEqual([{ id: "n", change: "added" }]);
    expect([...marks.deleting]).toEqual(["n"]);
  });
});

describe("step objects", () => {
  it("name each object an op event changed, with how it changed it", () => {
    const event = opEvent(1, {
      op_id: "b",
      type: "batch",
      ops: [
        { type: "add", object: note("a", 0, 0) },
        { type: "update", id: "b", kind: "note", patch: { x: 1 } },
        { type: "delete", id: "r", effects: [{ id: "c", patch: { parent: "", x: 1, y: 1 } }], deleted: ["d"] },
      ],
    });

    expect(stepObjects(event)).toEqual([
      { id: "a", change: "added" },
      { id: "b", change: "changed" },
      { id: "r", change: "deleted" },
      { id: "c", change: "changed" },
      { id: "d", change: "deleted" },
    ]);
  });

  it("count a revert's ops and the line ends it put back", () => {
    const event = opEvent(
      2,
      {
        op_id: "v",
        type: "revert",
        seq: 1,
        ops: [
          { type: "add", object: note("gate", 0, 0) },
          { type: "delete", id: "hall", deleted: ["scrap"] },
        ],
      },
      [{ id: "rope", points: [{ dx: 0, dy: 0 }, { object: "gate" }] }],
    );

    expect(stepObjects(event)).toEqual([
      { id: "gate", change: "added" },
      { id: "hall", change: "deleted" },
      { id: "scrap", change: "deleted" },
      { id: "rope", change: "changed" },
    ]);
  });

  it("name a plain delete's deleted children, and an object once, from before its first op to after its last", () => {
    const deletion = { ...opEvent(1, { op_id: "d", type: "delete", id: "hall" }), deleted: ["scrap"] };
    const readded = opEvent(2, {
      op_id: "b",
      type: "batch",
      ops: [
        { type: "delete", id: "n" },
        { type: "add", object: note("n", 0, 0) },
      ],
    });

    expect(stepObjects(deletion)).toEqual([
      { id: "hall", change: "deleted" },
      { id: "scrap", change: "deleted" },
    ]);
    expect(stepObjects(readded)).toEqual([{ id: "n", change: "changed" }]);
  });

  it("name the targets an op was sent to change", () => {
    const op: SubmittedOp = {
      op_id: "b",
      type: "batch",
      ops: [
        { type: "add", object: note("a", 0, 0) },
        { type: "update", id: "b", kind: "note", patch: { x: 1 } },
        { type: "delete", id: "c" },
      ],
    };

    expect(sentObjects(op)).toEqual([
      { id: "a", change: "added" },
      { id: "b", change: "changed" },
      { id: "c", change: "deleted" },
    ]);
  });

  it("reverse a step's changes for the revert that undid it", () => {
    expect(
      reversed([
        { id: "a", change: "added" },
        { id: "b", change: "changed" },
        { id: "c", change: "deleted" },
      ]),
    ).toEqual([
      { id: "a", change: "deleted" },
      { id: "b", change: "changed" },
      { id: "c", change: "added" },
    ]);
  });
});
