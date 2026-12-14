import { describe, expect, it } from "vitest";

import { SQUARE_GUIDE } from "../src/domain/geometry";
import { snappedHexCenter } from "../src/domain/hex";
import { newHex } from "../src/domain/model";
import { cellCenter, rulerDistance, rulerEnd } from "../src/domain/ruler";
import { lengthText, PLAIN_SQUARES } from "../src/domain/scale";
import type { Point } from "../src/domain/wire";
import { frame, line, objectsOf, point, room } from "./domain-fixtures";

const HEX_GUIDE = { kind: "hex", orientation: "flat", size: 40 } as const;

function expectPoint(at: Point, x: number, y: number): void {
  expect(at.x).toBeCloseTo(x, 10);
  expect(at.y).toBeCloseTo(y, 10);
}

describe("square cell centers", () => {
  it("snaps to the nearest cell center, half a period in from the grid lines", () => {
    expectPoint(cellCenter({ x: 12, y: 18 }, 10), 15, 15);
    expectPoint(cellCenter({ x: 4, y: 4 }, 10), 5, 5);
    expectPoint(cellCenter({ x: 25, y: 35 }, 10), 25, 35);
    expectPoint(cellCenter({ x: -12, y: -18 }, 10), -15, -15);
  });
});

describe("the ruler's snapped end", () => {
  const crypt = room("crypt", 30, 30, 40, 30);
  const objects = objectsOf(crypt);

  it("jumps to the center of the object whose outline contains the pointer", () => {
    expectPoint(rulerEnd({ x: 42, y: 38 }, objects, SQUARE_GUIDE, 0), 50, 45);
  });

  it("jumps to the center of the nearest object within half a square of the outline", () => {
    expectPoint(rulerEnd({ x: 73, y: 45 }, objects, SQUARE_GUIDE, 0), 50, 45);
  });

  it("falls back to the cell center with no object in reach", () => {
    expectPoint(rulerEnd({ x: 82, y: 46 }, objects, SQUARE_GUIDE, 0), 85, 45);
  });

  it("lets object snap beat the cell center under the pointer", () => {
    expectPoint(rulerEnd({ x: 31, y: 31 }, objects, SQUARE_GUIDE, 0), 50, 45);
  });

  it("never attaches to a line or a frame", () => {
    const withLineAndFrame = objectsOf(crypt, frame("keep", 100, 100, 60, 60), line("path", 0, 0, [{ dx: 90, dy: 90 }, { dx: 110, dy: 110 }]));

    expectPoint(rulerEnd({ x: 100, y: 100 }, withLineAndFrame, SQUARE_GUIDE, 0), 105, 105);
  });

  it("takes a point POI's dot as its outline", () => {
    const withDot = objectsOf(crypt, point("well", 80, 80));

    expectPoint(rulerEnd({ x: 83, y: 80 }, withDot, SQUARE_GUIDE, 2), 80, 80);
  });

  it("snaps to the hex lattice when the hex guide is active", () => {
    const hex = { ...newHex("tile", { x: 0, y: 0 }, { orientation: "flat" }), z: 1 };
    const withHex = objectsOf(hex);
    const pointer = { x: 52, y: 14 };

    expectPoint(rulerEnd(pointer, withHex, HEX_GUIDE, 0), snappedHexCenter(pointer, HEX_GUIDE).x, snappedHexCenter(pointer, HEX_GUIDE).y);
  });
});

describe("the ruler's readout", () => {
  it("measures Euclidean distance in world units", () => {
    expect(rulerDistance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
  });

  it("reads a distance rounded up, keeping an exact one ([UI-98f])", () => {
    expect(lengthText(37.41, PLAIN_SQUARES, "up")).toBe("3.75 sq");
    expect(lengthText(rulerDistance({ x: 0, y: 0 }, { x: 37.4, y: 0 }), PLAIN_SQUARES, "up")).toBe("3.74 sq");
    expect(lengthText(0, PLAIN_SQUARES, "up")).toBe("0 sq");
    expect(lengthText(50, PLAIN_SQUARES, "up")).toBe("5 sq");
    expect(lengthText(0.001, PLAIN_SQUARES, "up")).toBe("0.01 sq");
  });
});
