import { describe, expect, it } from "vitest";

import { clippingFrom, clippingText, copyOf, holdsImage, pasted } from "../src/domain/clipboard";
import type { Clipping } from "../src/domain/clipboard";
import type { ImageObject, NewObject } from "../src/domain/wire";
import { line, note, objectsOf, poi, room } from "./domain-fixtures";

function image(id: string, x: number, y: number, extra: Partial<ImageObject> = {}): ImageObject {
  return { id, kind: "image", parent: "", x, y, w: 40, h: 20, rot: 0, z: 1, props: { file: "f", natural_w: 40, natural_h: 20, label: "" }, ...extra };
}

function ids(): () => string {
  let next = 0;

  return () => `new-${++next}`;
}

function copied(selection: string[], objects: ReturnType<typeof objectsOf>): Clipping {
  const clipping = copyOf(selection, objects);
  if (!clipping) {
    throw new Error(`nothing copied for ${selection.join(", ")}`);
  }

  return clipping;
}

function only(objects: NewObject[]): NewObject {
  const [object, ...others] = objects;
  if (!object || others.length > 0) {
    throw new Error(`expected one object, got ${objects.length}`);
  }

  return object;
}

describe("copyOf", () => {
  it("copies nothing with nothing selected, or only objects that are gone", () => {
    expect(copyOf([], objectsOf(note("n", 0, 0)))).toBeNull();
    expect(copyOf(["gone"], new Map())).toBeNull();
  });

  it("keeps a child at its world anchor, world-parented and without z", () => {
    const clipping = copied(["n"], objectsOf(room("r", 100, 100, 200, 200), note("n", 10, 20, { parent: "r", z: 5 })));

    expect(only(clipping.objects)).toMatchObject({ id: "n", parent: "", x: 110, y: 120 });
    expect(clipping.objects[0]).not.toHaveProperty("z");
    expect(clipping.center).toEqual({ x: 160, y: 150 });
  });

  it("carries a room's children after it in z order, as they are under the room", () => {
    const objects = objectsOf(room("r", 0, 0, 200, 200), note("top", 50, 50, { parent: "r", z: 9 }), note("low", 10, 10, { parent: "r", z: 2 }), note("out", 300, 300));

    expect(copied(["r"], objects).objects.map((object) => [object.id, object.parent, object.x])).toEqual([
      ["r", "", 0],
      ["low", "r", 10],
      ["top", "r", 50],
    ]);
  });

  it("copies a selected child whose room is selected only as the room's child", () => {
    const objects = objectsOf(room("r", 0, 0, 200, 200), note("n", 10, 10, { parent: "r" }));

    expect(copied(["n", "r"], objects).objects.map((object) => object.id)).toEqual(["r", "n"]);
  });

  it("frees a line end attached to an object outside the copy at that object's center", () => {
    const objects = objectsOf(note("n", 100, 100, { w: 40, h: 40 }), line("l", 300, 120, [{ object: "n" }, { dx: 0, dy: 0 }]));
    const clipping = copied(["l"], objects);

    expect(only(clipping.objects).props).toMatchObject({ points: [{ dx: -180, dy: 0 }, { dx: 0, dy: 0 }] });
    expect(clipping.center).toEqual({ x: 210, y: 120 });
  });

  it("keeps a line end attached to an object in the copy, a room's child included, and puts lines last", () => {
    const objects = objectsOf(
      room("r", 0, 0, 100, 100),
      note("c", 10, 10, { parent: "r", w: 20, h: 20 }),
      note("b", 300, 0, { w: 40, h: 40 }),
      line("l", 0, 0, [{ object: "c" }, { object: "b" }]),
    );
    const clipping = copied(["l", "r", "b"], objects);

    expect(clipping.objects.map((object) => object.id)).toEqual(["r", "c", "b", "l"]);
    expect(clipping.objects.at(-1)!.props).toMatchObject({ points: [{ object: "c" }, { object: "b" }] });
  });

  it("carries a room's lines after its other children, still under the room", () => {
    const objects = objectsOf(
      room("r", 100, 100, 100, 100),
      line("l", 5, 5, [{ object: "c" }, { object: "r" }], { parent: "r", z: 1 }),
      note("c", 10, 10, { parent: "r", w: 20, h: 20, z: 2 }),
    );
    const clipping = copied(["r"], objects);

    expect(clipping.objects.map((object) => [object.id, object.parent, object.x])).toEqual([
      ["r", "", 100],
      ["c", "r", 10],
      ["l", "r", 5],
    ]);
    expect(clippingFrom(clippingText(clipping, "here"))).not.toBeNull();
  });

  it("copies a room's selected line world-parented, its Free ends against its world anchor", () => {
    const objects = objectsOf(room("r", 100, 100, 100, 100), line("l", 5, 5, [{ dx: 0, dy: 0 }, { object: "r" }], { parent: "r" }));

    expect(only(copied(["l"], objects).objects)).toMatchObject({ parent: "", x: 105, y: 105, props: { points: [{ dx: 0, dy: 0 }, { dx: 45, dy: 45 }] } });
  });

  it("centers the copy on the box bounding every copied object", () => {
    const clipping = copied(["a", "b"], objectsOf(note("a", 100, 100, { w: 40, h: 40 }), note("b", 200, 100, { w: 40, h: 40 })));

    expect(clipping.center).toEqual({ x: 170, y: 120 });
  });

  it("bounds a room's children with it", () => {
    const clipping = copied(["r"], objectsOf(room("r", 0, 0, 100, 100), note("n", 80, 10, { parent: "r", w: 40, h: 20 })));

    expect(clipping.center).toEqual({ x: 60, y: 50 });
  });
});

describe("pasted", () => {
  it("centers the copy on the pointer with a new id", () => {
    const objects = objectsOf(note("n", 100, 100, { w: 40, h: 40 }));
    const paste = pasted(copied(["n"], objects), { x: 300, y: 200 }, objects, 0, 10, ids());

    expect(only(paste.objects)).toMatchObject({ id: "new-1", kind: "note", parent: "", x: 280, y: 180, w: 40, h: 40 });
    expect(paste.selection).toEqual(["new-1"]);
  });

  it("snaps the copy to the grid", () => {
    const objects = objectsOf(note("n", 100, 100, { w: 40, h: 40 }));

    expect(only(pasted(copied(["n"], objects), { x: 303, y: 207 }, objects, 10, 10, ids()).objects)).toMatchObject({ x: 280, y: 190 });
  });

  it("parents the copy to the room it lands in", () => {
    const objects = objectsOf(room("r", 200, 100, 200, 200), note("n", 10, 10, { w: 40, h: 40 }));

    expect(only(pasted(copied(["n"], objects), { x: 300, y: 200 }, objects, 0, 10, ids()).objects)).toMatchObject({ parent: "r", x: 80, y: 80 });
  });

  it("centers a POI near a room's wall on the wall", () => {
    const objects = objectsOf(room("r", 100, 100, 100, 100), poi("p", 0, 0));

    expect(only(pasted(copied(["p"], objects), { x: 202, y: 150 }, objects, 10, 10, ids()).objects)).toMatchObject({ parent: "r", x: 95, y: 45 });
  });

  it("lands one grid period beside the original with the pointer off the board", () => {
    const objects = objectsOf(note("n", 100, 100, { w: 40, h: 40 }));

    expect(only(pasted(copied(["n"], objects), null, objects, 10, 10, ids()).objects)).toMatchObject({ x: 110, y: 110 });
    expect(only(pasted(copied(["n"], objects), null, objects, 0, 0, ids()).objects)).toMatchObject({ x: 120, y: 120 });
  });

  it("parents a pasted line to the room both its ends land in", () => {
    const objects = objectsOf(room("r", 200, 100, 200, 200), line("l", 10, 10, [{ dx: 0, dy: 0 }, { dx: 40, dy: 0 }]));

    expect(only(pasted(copied(["l"], objects), { x: 300, y: 200 }, objects, 0, 10, ids()).objects)).toMatchObject({ parent: "r", x: 80, y: 100 });
  });

  it("adds a room before its children, which go under the new room and stay out of the selection", () => {
    const objects = objectsOf(room("r", 100, 100, 100, 100), note("n", 10, 10, { parent: "r", w: 20, h: 20 }));
    const paste = pasted(copied(["r"], objects), { x: 450, y: 250 }, objects, 0, 10, ids());

    expect(paste.objects).toEqual([
      expect.objectContaining({ id: "new-1", kind: "room", x: 400, y: 200 }),
      expect.objectContaining({ id: "new-2", parent: "new-1", x: 10, y: 10 }),
    ]);
    expect(paste.selection).toEqual(["new-1"]);
  });

  it("moves a detached line so the midpoint of its ends is on the pointer", () => {
    const objects = objectsOf(note("n", 100, 100, { w: 40, h: 40 }), line("l", 300, 120, [{ object: "n" }, { dx: 0, dy: 0 }]));

    expect(only(pasted(copied(["l"], objects), { x: 210, y: 320 }, objects, 10, 10, ids()).objects)).toMatchObject({ kind: "line", parent: "", x: 300, y: 320 });
  });

  it("keeps the arrangement of several objects, snapping the first copied one", () => {
    const objects = objectsOf(note("a", 100, 100, { w: 40, h: 40 }), note("b", 203, 100, { w: 40, h: 40 }));
    const paste = pasted(copied(["a", "b"], objects), { x: 503, y: 304 }, objects, 10, 10, ids());

    expect(paste.objects.map((object) => [object.x, object.y])).toEqual([
      [430, 280],
      [533, 280],
    ]);
    expect(paste.selection).toEqual(["new-1", "new-2"]);
  });

  it("parents several objects by where they land, a pasted room included, adding rooms first", () => {
    const objects = objectsOf(note("n", 20, 20, { w: 20, h: 20 }), room("r", 0, 0, 100, 100));
    const paste = pasted(copied(["n", "r"], objects), { x: 550, y: 550 }, objects, 0, 10, ids());

    expect(paste.objects).toEqual([
      expect.objectContaining({ id: "new-2", kind: "room", x: 500, y: 500 }),
      expect.objectContaining({ id: "new-1", parent: "new-2", x: 20, y: 20 }),
    ]);
  });

  it("keeps a room's children in their copied z order", () => {
    const objects = objectsOf(
      room("r", 0, 0, 200, 200),
      image("top", 50, 50, { parent: "r", z: 9 }),
      note("low", 10, 10, { parent: "r", z: 2, w: 20, h: 20 }),
    );
    const paste = pasted(copied(["r"], objects), { x: 500, y: 500 }, objects, 0, 10, ids());

    expect(paste.objects.map((object) => object.kind)).toEqual(["room", "note", "image"]);
  });

  it("keeps the copy order of objects other than rooms and lines", () => {
    const objects = objectsOf(poi("p", 0, 0), note("n", 100, 0, { w: 20, h: 20 }), image("i", 200, 0), room("r", 400, 400, 50, 50));
    const paste = pasted(copied(["p", "n", "i", "r"], objects), { x: 500, y: 500 }, objects, 0, 10, ids());

    expect(paste.objects.map((object) => object.kind)).toEqual(["room", "poi", "note", "image"]);
  });

  it("attaches a line to the pasted copies of the objects it was attached to", () => {
    const objects = objectsOf(note("a", 100, 100, { w: 40, h: 40 }), note("b", 300, 100, { w: 40, h: 40 }), line("l", 0, 0, [{ object: "a" }, { object: "b" }]));
    const paste = pasted(copied(["a", "b", "l"], objects), { x: 300, y: 400 }, objects, 10, 10, ids());

    expect(paste.objects.at(-1)!.props).toMatchObject({ points: [{ object: "new-1" }, { object: "new-2" }] });
  });

  it("carries a line's bends with its anchor", () => {
    const objects = objectsOf(line("l", 0, 0, [{ dx: 100, dy: 100 }, { dx: 300, dy: 100 }], {}, [{ dx: 200, dy: 160 }]));
    const copy = only(pasted(copied(["l"], objects), null, objects, 25, 25, ids()).objects);

    expect(copy).toMatchObject({ x: 25, y: 25 });
    expect(copy.props).toMatchObject({ bends: [{ dx: 200, dy: 160 }] });
  });

  it("gives each paste of the same copy new ids", () => {
    const objects = objectsOf(note("n", 0, 0));
    const clipping = copied(["n"], objects);
    const newId = ids();

    expect([pasted(clipping, null, objects, 0, 10, newId).objects[0]!.id, pasted(clipping, null, objects, 0, 10, newId).objects[0]!.id]).toEqual(["new-1", "new-2"]);
  });
});

describe("clippingText and clippingFrom", () => {
  const object = { id: "a", parent: "", kind: "note", x: 0, y: 0, w: 1, h: 1, props: { text: "" } };
  const valid = { v: 2, chamber: "c", clipping: { objects: [object], center: { x: 0, y: 0 } } };

  function withObjects(objects: unknown[]): string {
    return JSON.stringify({ ...valid, clipping: { ...valid.clipping, objects } });
  }

  it("round trips a copy with its chamber", () => {
    const clipping = copied(["r"], objectsOf(room("r", 100, 100, 200, 200), note("n", 10, 20, { parent: "r" })));

    expect(clippingFrom(clippingText(clipping, "/c/x"))).toEqual({ clipping, chamber: "/c/x" });
  });

  it("rejects a copy of one object, as written before several could be copied", () => {
    const text = JSON.stringify({ v: 1, chamber: "c", clipping: { object, center: { x: 5, y: 5 }, children: [] } });

    expect(clippingFrom(text)).toBeNull();
  });

  it("rejects text that is not a clipping", () => {
    expect(clippingFrom(JSON.stringify(valid))).not.toBeNull();
    expect(clippingFrom("not json")).toBeNull();
    expect(clippingFrom("[]")).toBeNull();
    expect(clippingFrom(JSON.stringify({ ...valid, v: 3 }))).toBeNull();
    expect(clippingFrom(JSON.stringify({ ...valid, chamber: 1 }))).toBeNull();
    expect(clippingFrom(JSON.stringify({ ...valid, clipping: { ...valid.clipping, center: null } }))).toBeNull();
    expect(clippingFrom(withObjects([]))).toBeNull();
    expect(clippingFrom(withObjects([1]))).toBeNull();
    expect(clippingFrom(withObjects([{ ...object, kind: "dragon" }]))).toBeNull();
    expect(clippingFrom(withObjects([{ ...object, w: "1" }]))).toBeNull();
    expect(clippingFrom(withObjects([{ ...object, props: null }]))).toBeNull();
    expect(clippingFrom(withObjects([{ ...object, id: 1 }]))).toBeNull();
  });

  it("rejects a copy whose ids do not name earlier objects of the copy", () => {
    const rope = { ...object, id: "l", kind: "line", props: { points: [{ object: "a" }, { dx: 0, dy: 0 }] } };

    expect(clippingFrom(withObjects([object, rope]))).not.toBeNull();
    expect(clippingFrom(withObjects([rope, object]))).toBeNull();
    expect(clippingFrom(withObjects([object, object]))).toBeNull();
    expect(clippingFrom(withObjects([object, { ...object, id: "b", parent: "elsewhere" }]))).toBeNull();
    expect(clippingFrom(withObjects([object, { ...rope, props: { points: "a" } }]))).toBeNull();
  });
});

describe("holdsImage", () => {
  it("is true when any copied object is an image", () => {
    const base = copied(["n"], objectsOf(note("n", 0, 0)));
    const image = { ...base.objects[0]!, kind: "image" } as NewObject;

    expect(holdsImage(base)).toBe(false);
    expect(holdsImage({ ...base, objects: [...base.objects, image] })).toBe(true);
  });
});
