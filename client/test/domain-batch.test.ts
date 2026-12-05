import { describe, expect, it } from "vitest";

import { appliedOps, batched, sentOps } from "../src/domain/batch";
import { applyOpEvent, applySnapshot, createModel } from "../src/domain/model";
import type { ObjectOpDraft } from "../src/domain/wire";
import { note, opEvent, room } from "./domain-fixtures";

const remove = (id: string): ObjectOpDraft => ({ type: "delete", id });

describe("batching an action's ops", () => {
  it("sends nothing for no ops", () => {
    expect(batched([])).toBeNull();
  });

  it("sends a single op plain", () => {
    expect(batched([remove("a")])).toEqual({ type: "delete", id: "a" });
  });

  it("sends several ops as one batch, in order", () => {
    expect(batched([remove("a"), remove("b")])).toEqual({ type: "batch", ops: [remove("a"), remove("b")] });
  });

  it("names the ops an op sends", () => {
    expect(sentOps({ type: "batch", ops: [remove("a"), remove("b")] })).toEqual([remove("a"), remove("b")]);
    expect(sentOps(remove("a"))).toEqual([remove("a")]);
  });
});

describe("the ops an event applied", () => {
  it("gives a plain op the event's effects", () => {
    const effects = [{ id: "n", patch: { parent: "", x: 1, y: 1 } }];

    expect(appliedOps(opEvent(1, { op_id: "d", type: "delete", id: "r" }, effects))).toEqual([{ op: { op_id: "d", type: "delete", id: "r" }, effects }]);
  });

  it("gives each op of a batch its own effects", () => {
    const effects = [{ id: "n", patch: { parent: "", x: 1, y: 1 } }];
    const event = opEvent(1, { op_id: "b", type: "batch", ops: [{ type: "delete", id: "r", effects }, { type: "update", id: "m", kind: "note", patch: { x: 3 } }] });

    expect(appliedOps(event).map((applied) => applied.effects)).toEqual([effects, []]);
  });

  it("gives each op of a revert its own effects, then the revert the event's after them", () => {
    const released = [{ id: "n", patch: { parent: "", x: 1, y: 1 } }];
    const ends = [{ id: "l", points: [{ dx: 0, dy: 0 }, { object: "a" }] }];
    const event = opEvent(2, { op_id: "v", type: "revert", seq: 1, ops: [{ type: "add", object: note("a", 0, 0) }, { type: "delete", id: "r", effects: released, deleted: ["c"] }] }, ends);

    expect(appliedOps(event)).toEqual([
      { op: { type: "add", object: note("a", 0, 0) }, effects: [] },
      { op: { type: "delete", id: "r", effects: released, deleted: ["c"] }, effects: released, deleted: ["c"] },
      { op: { type: "revert", seq: 1 }, effects: ends },
    ]);
  });
});

describe("applying a batch event", () => {
  it("applies each op in order with its own effects, as one seq", () => {
    const model = createModel();
    applySnapshot(model, { client_id: "me", meta: { name: "", skull: false }, seq: 4, objects: [room("r", 100, 100, 40, 20), note("n", 5, 6, { parent: "r" }), note("m", 0, 0)], peers: [] });

    applyOpEvent(
      model,
      opEvent(5, {
        op_id: "b",
        type: "batch",
        ops: [
          { type: "delete", id: "r", effects: [{ id: "n", patch: { parent: "", x: 105, y: 106 } }] },
          { type: "update", id: "m", kind: "note", patch: { x: 30 } },
          { type: "add", object: note("o", 1, 1, { z: 9 }) },
        ],
      }),
    );

    expect(model.seq).toBe(5);
    expect(model.objects.has("r")).toBe(false);
    expect(model.objects.get("n")).toMatchObject({ parent: "", x: 105, y: 106 });
    expect(model.objects.get("m")?.x).toBe(30);
    expect(model.objects.get("o")?.z).toBe(9);
  });
});
