import { describe, expect, it } from "vitest";

import { clippingFrom, clippingText } from "../src/domain/clipboard";
import { objectCenter, snappedCorner, worldOutline } from "../src/domain/geometry";
import { HEX_RATIO, hexLattice, hexSize, isHexToolSize, regularHex, snappedHexCenter } from "../src/domain/hex";
import { hexToolGuide, newDrawnHex, newHex } from "../src/domain/model";
import type { HexOrientation, Point } from "../src/domain/wire";
import { frame, note, objectsOf } from "./domain-fixtures";

const SIZE = 40;
const ORIENTATIONS: readonly HexOrientation[] = ["flat", "pointy"];

function expectPoint(at: Point, x: number, y: number): void {
  expect(at.x).toBeCloseTo(x, 10);
  expect(at.y).toBeCloseTo(y, 10);
}

describe("the world hex lattice", () => {
  it.each(ORIENTATIONS)("breaks ties in world y, then x, on the %s lattice", (orientation) => {
    const { center, neighbor, inWorld, minor } = hexLattice(orientation, hexSize(orientation, SIZE));
    const snap = (point: Point) => snappedHexCenter(point, { kind: "hex", orientation, size: SIZE });
    const across = inWorld(0, minor);

    expectPoint(snap({ x: center.x + across.x / 2, y: center.y + across.y / 2 }), center.x, center.y);
    expectPoint(snap({ x: center.x - neighbor.x / 2, y: center.y - neighbor.y / 2 }), center.x - neighbor.x, center.y - neighbor.y);
    expectPoint(snap({ x: center.x - 2 * neighbor.x, y: center.y - 2 * neighbor.y }), center.x - 2 * neighbor.x, center.y - 2 * neighbor.y);
  });

  it("snaps a framed hex in world coordinates and keeps two parent anchors for its child", () => {
    const keep = frame("keep", 91, 92, 300, 300);
    const tile = { ...newHex("tile", { x: 0, y: 0 }, {}), z: 1, x: 9, y: 8, parent: keep.id };
    const scrap = note("scrap", 5, 6, { w: 10, h: 10, parent: tile.id });
    const objects = objectsOf(keep, tile, scrap);
    const outline = worldOutline(tile, objects);

    expectPoint(objectCenter(scrap, objects), 110, 111);
    expect("polygon" in outline && outline.polygon[0]).toEqual({ x: 100, y: 100 + SIZE * HEX_RATIO / 2 });
    expectPoint(snappedCorner(tile, { x: 120, y: 65 }, 10), 120, 2 * SIZE * HEX_RATIO);
  });

  it("refuses malformed hexes from the clipboard before computing a paste", () => {
    const tile = newHex("tile", { x: 0, y: 0 }, { orientation: "pointy" });
    const copy = { objects: [tile], center: { x: 0, y: 0 } };

    expect(clippingFrom(clippingText(copy, "chamber"))?.clipping).toEqual(copy);
    expect(clippingFrom(clippingText({ ...copy, objects: [{ ...tile, h: 20 }] }, "chamber"))).toBeNull();
  });
});

describe("hex tool sizes", () => {
  it.each(ORIENTATIONS)("accepts only representable regular boxes for %s", (orientation) => {
    for (const size of [0, -1, Infinity, Number.MIN_VALUE]) {
      expect(isHexToolSize(size, orientation)).toBe(false);
      expect(hexToolGuide({ size, orientation }).size).toBe(40);
      expect(regularHex(orientation, newHex("tile", { x: 0, y: 0 }, { orientation, size }))).toBe(true);
    }

    expect(isHexToolSize(2.5, orientation)).toBe(true);
    expect(isHexToolSize(1e-313, orientation)).toBe(true);
  });
});

describe("a drawn hex", () => {
  it.each([
    { to: { x: 150, y: 120 }, x: 100, y: 100 },
    { to: { x: 50, y: 80 }, x: 50, y: 100 - 50 * HEX_RATIO },
    { to: { x: 50, y: 120 }, x: 50, y: 100 },
    { to: { x: 150, y: 80 }, x: 100, y: 100 - 50 * HEX_RATIO },
    { to: { x: 150, y: 100 }, x: 100, y: 100 },
  ])("has a corner at the press and extends toward $to", ({ to, x, y }) => {
    const tile = newDrawnHex("tile", { x: 100, y: 100 }, to, {});

    expectPoint(tile, x, y);
    expect(tile.w).toBeCloseTo(50, 10);
    expect(tile.h).toBeCloseTo(50 * HEX_RATIO, 10);
  });

  it.each(ORIENTATIONS)("takes the larger %s size reaching the pointer, whatever the tool's size", (orientation) => {
    const tall = newDrawnHex("tile", { x: 0, y: 0 }, { x: 10, y: 60 }, { orientation, size: SIZE });

    expect(tall.h).toBeCloseTo(60, 10);
    expect(regularHex(orientation, tall)).toBe(true);
    expect(tall.props.orientation).toBe(orientation);
  });

  it("has no area at its press", () => {
    expect(newDrawnHex("tile", { x: 7, y: 9 }, { x: 7, y: 9 }, {})).toMatchObject({ w: 0, h: 0 });
  });
});
