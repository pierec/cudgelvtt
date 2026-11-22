import { describe, expect, it } from "vitest";

import { changesOf, moveOffset } from "../src/domain/changes";
import type { BoardObject, ObjectPatch } from "../src/domain/wire";
import { objectsOf, opEvent, poi, room } from "./domain-fixtures";

describe("move offset", () => {
  // The object as the patch leaves it, against the objects after the op.
  const slide = (before: BoardObject[], patch: ObjectPatch, id = "p", after = before.map((o) => (o.id === id ? ({ ...o, ...patch } as BoardObject) : o))) =>
    moveOffset(id, patch, objectsOf(...before), objectsOf(...after));

  it("points from where a moved object is back to where it was", () => {
    expect(slide([poi("p", 10, 20)], { x: 50, y: 0 })).toEqual({ x: -40, y: 20 });
  });

  it("keeps the axis a patch leaves alone", () => {
    expect(slide([poi("p", 10, 20)], { x: 30 })).toEqual({ x: -20, y: 0 });
  });

  it("is undefined for a resize, which also moves the corner", () => {
    expect(slide([poi("p", 10, 20)], { x: 0, w: 40 })).toBeUndefined();
  });

  it("is undefined for a change that does not move", () => {
    expect(slide([poi("p", 10, 20)], { z: 3 })).toBeUndefined();
    expect(slide([poi("p", 10, 20)], { x: 10, y: 20 })).toBeUndefined();
    expect(moveOffset("p", { x: 10 }, objectsOf(), objectsOf())).toBeUndefined();
  });

  it("starts from the room's anchor when an object leaves it for the world", () => {
    const r = room("r", 100, 200, 300, 300);

    expect(slide([r, poi("p", 10, 20, { parent: "r" })], { parent: "", x: 300, y: 400 })).toEqual({ x: -190, y: -180 });
  });

  it("ends at the room's anchor when an object enters it from the world", () => {
    const r = room("r", 100, 200, 300, 300);

    expect(slide([r, poi("p", 300, 400)], { parent: "r", x: 10, y: 20 })).toEqual({ x: 190, y: 180 });
  });

  it("goes between the anchors of two rooms", () => {
    const a = room("a", 100, 0, 300, 300);
    const b = room("b", 0, 500, 300, 300);

    expect(slide([a, b, poi("p", 10, 20, { parent: "a" })], { parent: "b", x: 5, y: 5 })).toEqual({ x: 105, y: -485 });
  });

  it("is undefined when a new parent keeps the world position", () => {
    const r = room("r", 100, 200, 300, 300);

    expect(slide([r, poi("p", 110, 220)], { parent: "r", x: 10, y: 20 })).toBeUndefined();
    expect(slide([r, poi("p", 10, 20, { parent: "r" })], { parent: "", x: 110, y: 220 })).toBeUndefined();
  });

  it("resolves the new anchor against the objects after the op", () => {
    const before = [room("r", 0, 0, 300, 300), poi("p", 10, 10, { parent: "r" })];
    const after = [room("r", 50, 0, 300, 300), poi("p", 20, 10, { parent: "r" })];

    expect(moveOffset("p", { x: 20 }, objectsOf(...before), objectsOf(...after))).toEqual({ x: -60, y: 0 });
  });
});

describe("changes of an op event", () => {
  it("names an added object as changed", () => {
    const after = objectsOf(poi("p", 0, 0));
    const event = opEvent(1, { op_id: "o", type: "add", object: poi("p", 0, 0) });

    expect(changesOf(event, [], after)).toEqual({ changed: ["p"], removed: [] });
  });

  it("names an updated object as changed", () => {
    const after = objectsOf(poi("p", 5, 0));
    const event = opEvent(1, { op_id: "o", type: "update", id: "p", kind: "poi", patch: { x: 5 } });

    expect(changesOf(event, ["p"], after)).toEqual({ changed: ["p"], removed: [] });
  });

  it("names a deleted object as removed and the objects its effects patched as changed", () => {
    const after = objectsOf(poi("q", 0, 0));
    const event = opEvent(1, { op_id: "o", type: "delete", id: "r" }, [{ id: "q", patch: { x: 0 } }]);

    expect(changesOf(event, ["r", "q"], after)).toEqual({ changed: ["q"], removed: ["r"] });
  });

  it("names every object as removed by a clear", () => {
    const event = opEvent(1, { op_id: "o", type: "clear" });

    expect(changesOf(event, ["r", "q"], objectsOf())).toEqual({ changed: [], removed: ["r", "q"] });
  });

  it("names what every op of a batch changed and removed", () => {
    const after = objectsOf(poi("p", 5, 0), poi("q", 0, 0), poi("n", 0, 0));
    const event = opEvent(1, {
      op_id: "o",
      type: "batch",
      ops: [
        { type: "update", id: "p", kind: "poi", patch: { x: 5 } },
        { type: "delete", id: "r", effects: [{ id: "q", patch: { x: 0 } }] },
        { type: "add", object: poi("n", 0, 0) },
      ],
    });

    expect(changesOf(event, ["p", "q", "r"], after)).toEqual({ changed: ["p", "q", "n"], removed: ["r"] });
  });

  it("names nothing for a meta change", () => {
    const after = objectsOf(poi("p", 0, 0));
    const event = opEvent(1, { op_id: "o", type: "meta", patch: { name: "Crypt" } });

    expect(changesOf(event, ["p"], after)).toEqual({ changed: [], removed: [] });
  });
});
