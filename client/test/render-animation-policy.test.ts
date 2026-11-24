import { describe, expect, it } from "vitest";

import { animationsOf } from "../src/render/animation/policy";
import type { OpChange } from "../src/render/animation/policy";
import { layout } from "../src/render/layout";
import type { BoardObject, OpEvent } from "../src/domain/wire";
import { objectsOf, opEvent, poi, room } from "./domain-fixtures";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

describe("animations of an op event", () => {
  const change = (event: OpEvent, before: BoardObject[], after: BoardObject[], own = false): OpChange => ({
    event,
    before: objectsOf(...before),
    after: objectsOf(...after),
    renderListBefore: layout(objectsOf(...before), textMeasure),
    own,
  });

  const itemOf = (objects: BoardObject[], id: string) => layout(objectsOf(...objects), textMeasure).find((item) => item.id === id)!;

  const move = opEvent(1, { op_id: "o", type: "update", id: "p", kind: "poi", patch: { x: 50 } });

  it("leaves a ghost of another member's moved object, slides it over from where it was and gives it a halo", () => {
    const before = [poi("p", 10, 20)];

    expect(animationsOf(change(move, before, [poi("p", 50, 20)]))).toEqual([
      { kind: "ghost", item: itemOf(before, "p"), strength: "full" },
      { kind: "slide", id: "p", offset: { x: -40, y: 0 } },
      { kind: "halo", id: "p", strength: "full" },
    ]);
  });

  it("gives this seat's own move only a faint halo", () => {
    expect(animationsOf(change(move, [poi("p", 10, 20)], [poi("p", 50, 20)], true))).toEqual([{ kind: "halo", id: "p", strength: "faint" }]);
  });

  it("gives a moved object that was not laid out only a halo", () => {
    const event = change(move, [poi("p", 10, 20)], [poi("p", 50, 20)]);

    expect(animationsOf({ ...event, renderListBefore: [] })).toEqual([{ kind: "halo", id: "p", strength: "full" }]);
  });

  it("fades in another member's new object", () => {
    const event = opEvent(1, { op_id: "o", type: "add", object: poi("n", 0, 0) });

    expect(animationsOf(change(event, [], [poi("n", 0, 0)]))).toEqual([{ kind: "appear", id: "n" }]);
  });

  it("gives this seat's own new object a faint halo", () => {
    const event = opEvent(1, { op_id: "o", type: "add", object: poi("n", 0, 0) });

    expect(animationsOf(change(event, [], [poi("n", 0, 0)], true))).toEqual([{ kind: "halo", id: "n", strength: "faint" }]);
  });

  it("gives an object changed in place a halo", () => {
    const event = opEvent(1, { op_id: "o", type: "update", id: "p", kind: "poi", patch: { z: 3 } });

    expect(animationsOf(change(event, [poi("p", 0, 0)], [poi("p", 0, 0, { z: 3 })]))).toEqual([{ kind: "halo", id: "p", strength: "full" }]);
  });

  it("leaves a ghost of a deleted object, faint for this seat's own delete", () => {
    const before = [poi("p", 0, 0)];
    const event = opEvent(1, { op_id: "o", type: "delete", id: "p" });

    expect(animationsOf(change(event, before, []))).toEqual([{ kind: "ghost", item: itemOf(before, "p"), strength: "full" }]);
    expect(animationsOf(change(event, before, [], true))).toEqual([{ kind: "ghost", item: itemOf(before, "p"), strength: "faint" }]);
  });

  it("starts what every op of a batch calls for", () => {
    const before = [poi("p", 10, 0), poi("r", 0, 0)];
    const event = opEvent(1, {
      op_id: "o",
      type: "batch",
      ops: [
        { type: "update", id: "p", kind: "poi", patch: { x: 30 } },
        { type: "delete", id: "r" },
        { type: "add", object: poi("n", 0, 0) },
      ],
    });

    expect(animationsOf(change(event, before, [poi("p", 30, 0), poi("n", 0, 0)]))).toEqual([
      { kind: "ghost", item: itemOf(before, "r"), strength: "full" },
      { kind: "ghost", item: itemOf(before, "p"), strength: "full" },
      { kind: "slide", id: "p", offset: { x: -20, y: 0 } },
      { kind: "halo", id: "p", strength: "full" },
      { kind: "appear", id: "n" },
    ]);
  });

  it("leaves a ghost of every object a clear removes, and nothing else", () => {
    const before = [room("r", 0, 0, 40, 40), poi("p", 10, 10)];
    const event = opEvent(1, { op_id: "o", type: "clear" });

    expect(animationsOf(change(event, before, []))).toEqual(layout(objectsOf(...before), textMeasure).map((item) => ({ kind: "ghost", item, strength: "full" })));
  });

  it("starts nothing for a meta change", () => {
    const event = opEvent(1, { op_id: "o", type: "meta", patch: { name: "Crypt" } });

    expect(animationsOf(change(event, [poi("p", 0, 0)], [poi("p", 0, 0)]))).toEqual([]);
  });
});
