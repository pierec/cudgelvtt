import { describe, expect, it } from "vitest";

import { layout } from "../src/render/layout";
import type { Point } from "../src/domain/wire";
import type { LineItem } from "../src/render/layout";
import { HANDLE_REACH, LINE_REACH, entryAt, frameInteriorAt, handleAt } from "../src/render/pick";
import { frame, line, objectsOf, poi, point, room } from "./domain-fixtures";

const textMeasure = (text: string): number => text.length;

describe("entryAt", () => {
  it("hits a frame on its border and its label, never inside", () => {
    const list = layout(objectsOf(frame("f", 0, 0, 200, 100, {}, { label: "Keep" }), room("r", 20, 20, 40, 40)), textMeasure);
    const item = list.find((entry) => entry.id === "f");
    const label = item?.kind === "frame" ? item.label : undefined;

    expect(entryAt(list, { x: 100, y: 100 })?.id).toBe("f");
    expect(entryAt(list, { x: 40, y: 40 })?.id).toBe("r");
    expect(entryAt(list, { x: 150, y: 50 })).toBeUndefined();
    expect(label).toBeDefined();
    expect(entryAt(list, { x: label?.x ?? NaN, y: (label?.y ?? NaN) + (label?.size ?? NaN) / 4 })?.id).toBe("f");
  });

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

  it("hits an ellipse room or POI by its radii, not its box", () => {
    const roomList = layout(objectsOf(room("e", 0, 0, 100, 100, {}, { shape: "ellipse" })), textMeasure);
    const poiList = layout(objectsOf(poi("p", 0, 0, { w: 100, h: 100 }, { shape: "ellipse" })), textMeasure);

    expect(entryAt(roomList, { x: 3, y: 3 })).toBeUndefined();
    expect(entryAt(roomList, { x: 50, y: 50 })?.id).toBe("e");
    expect(entryAt(poiList, { x: 3, y: 3 })).toBeUndefined();
    expect(entryAt(poiList, { x: 50, y: 50 })?.id).toBe("p");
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

  describe("under a line attached to the object", () => {
    it("hits the attached POI rather than the line drawn above it", () => {
      const list = layout(objectsOf(point("p", 100, 100, { z: 1 }), line("l", 0, 0, [{ object: "p" }, { dx: 200, dy: 100 }], { z: 2 })), textMeasure, 1);

      expect(entryAt(list, { x: 102, y: 101 }, LINE_REACH)?.id).toBe("p");
      expect(entryAt(list, { x: 150, y: 100 }, LINE_REACH)?.id).toBe("l");
    });

    it("hits the attached room rather than the line over it", () => {
      const list = layout(objectsOf(room("r", 0, 0, 100, 100, { z: 1 }), line("l", 0, 0, [{ object: "r" }, { dx: 300, dy: 50 }], { z: 2 })), textMeasure, 1);

      expect(entryAt(list, { x: 97, y: 52 }, LINE_REACH)?.id).toBe("r");
    });

    it("hits the line along its length inside the room it is attached to", () => {
      const list = layout(objectsOf(room("r", 0, 0, 200, 200, { z: 1 }), line("l", 0, 0, [{ object: "r" }, { dx: 50, dy: 100 }], { z: 2 }, [{ dx: 25, dy: 20 }])), textMeasure, 1);
      const middle = list[1] as LineItem;
      const mid = middle.path[Math.floor(middle.path.length / 2)] as Point;

      expect(entryAt(list, mid, LINE_REACH)?.id).toBe("l");
    });

    it("hits the attached room at the line's drawn first end", () => {
      const list = layout(objectsOf(room("r", 0, 0, 200, 200, { z: 1 }), line("l", 0, 0, [{ object: "r" }, { dx: 50, dy: 100 }], { z: 2 })), textMeasure, 1);
      const [first] = (list[1] as LineItem).path as [Point];

      expect(entryAt(list, first, LINE_REACH)?.id).toBe("r");
    });

    it("keeps the line over an object it is not attached to", () => {
      const list = layout(objectsOf(room("map", 0, 0, 400, 400, { z: 1 }), point("p", 100, 100, { z: 1 }), line("l", 0, 0, [{ object: "p" }, { dx: 300, dy: 100 }], { z: 2 })), textMeasure, 1);

      expect(entryAt(list, { x: 200, y: 100 }, LINE_REACH)?.id).toBe("l");
    });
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

describe("frameInteriorAt", () => {
  it("takes the smallest frame holding the point", () => {
    const list = layout(objectsOf(frame("big", 0, 0, 400, 400), frame("small", 50, 50, 100, 100)), textMeasure);

    expect(frameInteriorAt(list, { x: 100, y: 100 })?.id).toBe("small");
    expect(frameInteriorAt(list, { x: 300, y: 300 })?.id).toBe("big");
    expect(frameInteriorAt(list, { x: 500, y: 500 })).toBeUndefined();
  });

  it("takes the topmost of two equal frames", () => {
    const list = layout(objectsOf(frame("over", 0, 0, 100, 100, { z: 2 }), frame("under", 0, 0, 100, 100, { z: 1 })), textMeasure);

    expect(frameInteriorAt(list, { x: 50, y: 50 })?.id).toBe("over");
  });

  it("considers only the frames it is narrowed to", () => {
    const list = layout(objectsOf(frame("big", 0, 0, 400, 400), frame("small", 50, 50, 100, 100)), textMeasure);

    expect(frameInteriorAt(list, { x: 100, y: 100 }, (id) => id === "big")?.id).toBe("big");
  });
});
