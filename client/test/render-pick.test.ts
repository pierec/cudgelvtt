import { describe, expect, it } from "vitest";

import { layout } from "../src/render/layout";
import { HANDLE_REACH, LINE_REACH, entryAt, handleAt } from "../src/render/pick";
import { line, objectsOf, poi, point, room } from "./domain-fixtures";

const textMeasure = (text: string): number => text.length;

describe("entryAt", () => {
  it("hits the topmost entry", () => {
    const list = layout(objectsOf(room("under", 0, 0, 100, 100, { z: 1 }), poi("over", 50, 50, { w: 100, h: 100, z: 2 })), textMeasure);

    expect(entryAt(list, { x: 60, y: 60 })?.id).toBe("over");
    expect(entryAt(list, { x: 10, y: 10 })?.id).toBe("under");
  });

  it("misses outside every outline", () => {
    expect(entryAt(layout(objectsOf(room("r", 0, 0, 10, 10)), textMeasure), { x: 20, y: 20 })).toBeUndefined();
  });

  it("does not hit a corner of the box outside a triangle", () => {
    const list = layout(objectsOf(poi("t", 0, 0, { w: 100, h: 100 }, { shape: "poly", points: [{ x: 0.5, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] })), textMeasure);

    expect(entryAt(list, { x: 2, y: 2 })).toBeUndefined();
    expect(entryAt(list, { x: 50, y: 60 })?.id).toBe("t");
  });

  it("hits an ellipse by its radii, not its box", () => {
    const list = layout(objectsOf(room("e", 0, 0, 100, 100, {}, { shape: "ellipse" })), textMeasure);

    expect(entryAt(list, { x: 3, y: 3 })).toBeUndefined();
    expect(entryAt(list, { x: 50, y: 50 })?.id).toBe("e");
  });

  it("hits a point POI by its dot", () => {
    const list = layout(objectsOf(point("w", 150, 150)), textMeasure, 1);

    expect(entryAt(list, { x: 152, y: 151 })?.id).toBe("w");
    expect(entryAt(list, { x: 156, y: 150 })).toBeUndefined();
  });

  it("hits a line within half its width plus the reach", () => {
    const list = layout(objectsOf(line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 100, dy: 0 }])), textMeasure, 1);
    const half = 0.75;

    expect(entryAt(list, { x: 50, y: half - 0.1 })?.id).toBe("l");
    expect(entryAt(list, { x: 50, y: half + 0.1 })).toBeUndefined();
    expect(entryAt(list, { x: 50, y: half + LINE_REACH - 0.1 }, LINE_REACH)?.id).toBe("l");
    expect(entryAt(list, { x: 50, y: half + LINE_REACH + 0.1 }, LINE_REACH)).toBeUndefined();
  });

  it("measures to the nearest segment of a curved path", () => {
    const list = layout(objectsOf(line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 100, dy: 50 }], {}, [{ dx: 75, dy: 0 }])), textMeasure);

    expect(entryAt(list, { x: 0, y: 0 })?.id).toBe("l");
    expect(entryAt(list, { x: 100, y: 50 })?.id).toBe("l");
  });
});

describe("handleAt", () => {
  const [item] = layout(objectsOf(room("r", 0, 0, 100, 100)), textMeasure);

  it("finds the corner within reach", () => {
    expect(handleAt(item!, { x: 103, y: 4 }, HANDLE_REACH)).toBe(1);
    expect(handleAt(item!, { x: 2, y: 98 }, HANDLE_REACH)).toBe(3);
  });

  it("finds none away from the corners", () => {
    expect(handleAt(item!, { x: 50, y: 50 }, HANDLE_REACH)).toBe(-1);
  });

  it("caps the reach at a quarter of the diagonal on a small object", () => {
    const [small] = layout(objectsOf(room("s", 0, 0, 6, 8)), textMeasure);

    expect(handleAt(small!, { x: 2, y: 2 }, HANDLE_REACH)).toBe(-1);
    expect(handleAt(small!, { x: 0, y: 1 }, HANDLE_REACH)).toBe(0);
  });
});
