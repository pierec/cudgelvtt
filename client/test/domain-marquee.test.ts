import { describe, expect, it } from "vitest";

import { objectsInside } from "../src/domain/marquee";
import { line, note, objectsOf, point, room } from "./domain-fixtures";

describe("objects inside a dragged rectangle", () => {
  it("selects what lies wholly inside, in draw order", () => {
    const objects = objectsOf(note("b", 200, 100, { w: 40, h: 40, z: 1 }), note("a", 100, 100, { w: 40, h: 40, z: 2 }), note("c", 400, 100, { w: 40, h: 40 }));

    expect(objectsInside(objects, { x: 80, y: 80 }, { x: 260, y: 160 })).toEqual(["b", "a"]);
  });

  it("leaves out an object only partly inside", () => {
    const objects = objectsOf(note("a", 100, 100, { w: 40, h: 40 }), note("b", 200, 100, { w: 40, h: 40 }));

    expect(objectsInside(objects, { x: 80, y: 80 }, { x: 220, y: 160 })).toEqual(["a"]);
  });

  it("takes the rectangle from either pair of corners", () => {
    const objects = objectsOf(note("a", 100, 100, { w: 40, h: 40 }));

    expect(objectsInside(objects, { x: 160, y: 160 }, { x: 80, y: 80 })).toEqual(["a"]);
  });

  it("measures an ellipse by its outline, not its box corners", () => {
    const objects = objectsOf(room("pool", 100, 100, 100, 100, {}, { shape: "ellipse" }));

    expect(objectsInside(objects, { x: 99, y: 99 }, { x: 201, y: 201 })).toEqual(["pool"]);
    expect(objectsInside(objects, { x: 101, y: 99 }, { x: 201, y: 201 })).toEqual([]);
  });

  it("measures a line by its drawn path", () => {
    const objects = objectsOf(line("l", 100, 100, [{ dx: 0, dy: 0 }, { dx: 100, dy: 0 }]));

    expect(objectsInside(objects, { x: 90, y: 90 }, { x: 210, y: 110 })).toEqual(["l"]);
    expect(objectsInside(objects, { x: 90, y: 90 }, { x: 190, y: 110 })).toEqual([]);
  });

  it("measures a point POI by its dot", () => {
    const objects = objectsOf(point("p", 100, 100));

    expect(objectsInside(objects, { x: 95, y: 95 }, { x: 105, y: 105 }, 4)).toEqual(["p"]);
    expect(objectsInside(objects, { x: 97, y: 97 }, { x: 105, y: 105 }, 4)).toEqual([]);
  });

  it("selects children by their place in the world", () => {
    const objects = objectsOf(room("r", 100, 100, 200, 200), note("n", 10, 10, { parent: "r", w: 20, h: 20 }));

    expect(objectsInside(objects, { x: 105, y: 105 }, { x: 135, y: 135 })).toEqual(["n"]);
  });
});
