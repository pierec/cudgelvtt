import { describe, expect, it } from "vitest";

import { copyOf, pasted } from "../src/domain/clipboard";
import type { Clipping } from "../src/domain/clipboard";
import { line, note, objectsOf, poi, room } from "./domain-fixtures";

function ids(): () => string {
  let next = 0;

  return () => `new-${++next}`;
}

function copied(id: string, objects: ReturnType<typeof objectsOf>): Clipping {
  const clipping = copyOf(id, objects);
  if (!clipping) {
    throw new Error(`nothing copied for ${id}`);
  }

  return clipping;
}

describe("copyOf", () => {
  it("copies nothing for an object that is gone", () => {
    expect(copyOf("gone", new Map())).toBeNull();
  });

  it("keeps a child at its world anchor, world-parented and without z", () => {
    const clipping = copied("n", objectsOf(room("r", 100, 100, 200, 200), note("n", 10, 20, { parent: "r", z: 5 })));

    expect(clipping.object).toMatchObject({ id: "n", parent: "", x: 110, y: 120 });
    expect(clipping.object).not.toHaveProperty("z");
    expect(clipping.center).toEqual({ x: 160, y: 150 });
  });

  it("carries a room's children in z order, as they are under the room", () => {
    const objects = objectsOf(room("r", 0, 0, 200, 200), note("top", 50, 50, { parent: "r", z: 9 }), note("low", 10, 10, { parent: "r", z: 2 }), note("out", 300, 300));

    expect(copied("r", objects).children.map((child) => [child.id, child.parent, child.x])).toEqual([
      ["low", "r", 10],
      ["top", "r", 50],
    ]);
  });

  it("detaches a line, freeing each Attached end at its object's center", () => {
    const objects = objectsOf(note("n", 100, 100, { w: 40, h: 40 }), line("l", 300, 120, [{ object: "n" }, { dx: 0, dy: 0 }]));
    const clipping = copied("l", objects);

    expect(clipping.object.props).toMatchObject({ points: [{ dx: -180, dy: 0 }, { dx: 0, dy: 0 }] });
    expect(clipping.center).toEqual({ x: 210, y: 120 });
  });
});

describe("pasted", () => {
  it("centers the copy on the pointer with a new id", () => {
    const objects = objectsOf(note("n", 100, 100, { w: 40, h: 40 }));
    const [copy] = pasted(copied("n", objects), { x: 300, y: 200 }, objects, 0, 10, ids());

    expect(copy).toMatchObject({ id: "new-1", kind: "note", parent: "", x: 280, y: 180, w: 40, h: 40 });
  });

  it("snaps the copy to the grid", () => {
    const objects = objectsOf(note("n", 100, 100, { w: 40, h: 40 }));
    const [copy] = pasted(copied("n", objects), { x: 303, y: 207 }, objects, 10, 10, ids());

    expect(copy).toMatchObject({ x: 280, y: 190 });
  });

  it("parents the copy to the room it lands in", () => {
    const objects = objectsOf(room("r", 200, 100, 200, 200), note("n", 10, 10, { w: 40, h: 40 }));
    const [copy] = pasted(copied("n", objects), { x: 300, y: 200 }, objects, 0, 10, ids());

    expect(copy).toMatchObject({ parent: "r", x: 80, y: 80 });
  });

  it("centers a POI near a room's wall on the wall", () => {
    const objects = objectsOf(room("r", 100, 100, 100, 100), poi("p", 0, 0));
    const [copy] = pasted(copied("p", objects), { x: 202, y: 150 }, objects, 10, 10, ids());

    expect(copy).toMatchObject({ parent: "r", x: 95, y: 45 });
  });

  it("lands one grid period beside the original with the pointer off the board", () => {
    const objects = objectsOf(note("n", 100, 100, { w: 40, h: 40 }));

    expect(pasted(copied("n", objects), null, objects, 10, 10, ids())[0]).toMatchObject({ x: 110, y: 110 });
    expect(pasted(copied("n", objects), null, objects, 0, 0, ids())[0]).toMatchObject({ x: 120, y: 120 });
  });

  it("adds a room before its children, which go under the new room", () => {
    const objects = objectsOf(room("r", 100, 100, 100, 100), note("n", 10, 10, { parent: "r" }));
    const [copy, ...children] = pasted(copied("r", objects), { x: 450, y: 250 }, objects, 0, 10, ids());

    expect(copy).toMatchObject({ id: "new-1", kind: "room", x: 400, y: 200 });
    expect(children).toEqual([expect.objectContaining({ id: "new-2", parent: "new-1", x: 10, y: 10 })]);
  });

  it("moves a detached line so the midpoint of its ends is on the pointer", () => {
    const objects = objectsOf(note("n", 100, 100, { w: 40, h: 40 }), line("l", 300, 120, [{ object: "n" }, { dx: 0, dy: 0 }]));
    const [copy] = pasted(copied("l", objects), { x: 210, y: 320 }, objects, 10, 10, ids());

    expect(copy).toMatchObject({ kind: "line", parent: "", x: 300, y: 320 });
  });

  it("gives each paste of the same copy new ids", () => {
    const objects = objectsOf(note("n", 0, 0));
    const clipping = copied("n", objects);
    const newId = ids();

    expect([pasted(clipping, null, objects, 0, 10, newId)[0].id, pasted(clipping, null, objects, 0, 10, newId)[0].id]).toEqual(["new-1", "new-2"]);
  });
});
