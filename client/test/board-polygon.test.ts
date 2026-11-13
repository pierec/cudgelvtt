import { describe, expect, it } from "vitest";

import { MAX_POLYGON_POINTS } from "../src/domain/geometry";
import { polygonClick } from "../src/board/tools/polygon";

const REACH = 8;

describe("polygonClick", () => {
  it("adds each click as a vertex, snapped to the grid", () => {
    expect(polygonClick([], { x: 12, y: 18 }, REACH, 10)).toEqual({ finish: false, vertices: [{ x: 10, y: 20 }] });
    expect(polygonClick([{ x: 0, y: 0 }], { x: 103, y: 2 }, REACH, 0)).toEqual({ finish: false, vertices: [{ x: 0, y: 0 }, { x: 103, y: 2 }] });
  });

  it("finishes on the first vertex once there are three", () => {
    const triangle = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];

    expect(polygonClick(triangle, { x: 3, y: 2 }, REACH, 0)).toEqual({ finish: true });
  });

  it("ignores a click on the first vertex before there are three, and one repeating the last", () => {
    const two = [{ x: 0, y: 0 }, { x: 100, y: 0 }];

    expect(polygonClick(two, { x: 2, y: 2 }, REACH, 0)).toEqual({ finish: false, vertices: two });
    expect(polygonClick(two, { x: 101, y: 1 }, REACH, 0)).toEqual({ finish: false, vertices: two });
    expect(polygonClick(two, { x: 140, y: 4 }, REACH, 100)).toEqual({ finish: false, vertices: two });
  });

  it("adds nothing past the most vertices a polygon may have", () => {
    const full = Array.from({ length: MAX_POLYGON_POINTS }, (_, index) => ({ x: index * 50, y: (index % 2) * 50 }));

    expect(polygonClick(full, { x: 0, y: 500 }, REACH, 0)).toEqual({ finish: false, vertices: full });
  });
});
