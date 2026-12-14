import { describe, expect, it } from "vitest";

import {
  committedScale,
  drawnSizeReading,
  frameLegend,
  hexReading,
  hexStep,
  lengthText,
  NO_SCALES,
  PLAIN_SQUARES,
  plainDecimal,
  ownScales,
  readScale,
  rulerReading,
  scalesIn,
  scaleText,
  shownAmount,
  sizeReading,
  sizeText,
  squareReading,
  stepLine,
  typedLength,
  withFrameScales,
} from "../src/domain/scale";
import type { Scales } from "../src/domain/scale";
import type { HexObject } from "../src/domain/wire";
import { frame, objectsOf, poi, room } from "./domain-fixtures";

const FEET = { amount: 5, unit: "ft" };
const METRES = { amount: 1.5, unit: "m" };
const MILES = { amount: 6, unit: "mi" };
const CHAMBER: Scales = { square_scale: FEET, hex_scale: MILES };

function hex(id: string, x: number, y: number, size: number, extra: Partial<HexObject> = {}): HexObject {
  return { id, kind: "hex", parent: "", x, y, w: size, h: size * (Math.sqrt(3) / 2), rot: 0, z: 1, props: { orientation: "flat", label: "", color: "#d9d2c3" }, ...extra };
}

describe("reading a scale field's text", () => {
  it("reads a number then a unit, with either decimal mark and spaces ignored", () => {
    expect(readScale("5 ft")).toEqual(FEET);
    expect(readScale("1.5m")).toEqual(METRES);
    expect(readScale(" 1,5 m ")).toEqual(METRES);
    expect(readScale("6  mi")).toEqual(MILES);
    expect(readScale(".5 mi")).toEqual({ amount: 0.5, unit: "mi" });
    expect(readScale("5 leagues by night")).toEqual({ amount: 5, unit: "leagues by night" });
  });

  it("reads no scale without a positive number and a unit the server keeps", () => {
    for (const text of ["", "5", "1.5", "ft", "0 ft", "5 leagues by nights", "5 f\u0007t", "55", "1.2.3 ft", "-5 ft"]) {
      expect(readScale(text), text).toBeNull();
    }
  });
});

describe("showing a scale", () => {
  it("writes its amount in full, never in exponent form", () => {
    expect(scaleText({ amount: 0.125, unit: "ft" })).toBe("0.125 ft");
    expect(scaleText({ amount: 0.0000001, unit: "mi" })).toBe("0.0000001 mi");
    expect(readScale(scaleText({ amount: 0.0000001, unit: "mi" }))).toEqual({ amount: 0.0000001, unit: "mi" });
  });

  it("writes any number in plain decimal notation", () => {
    expect(plainDecimal(1.5e-7)).toBe("0.00000015");
    expect(plainDecimal(1e21)).toBe("1000000000000000000000");
    expect(plainDecimal(1.25e22)).toBe("12500000000000000000000");
    expect(plainDecimal(42)).toBe("42");
  });

  it("names one step only under a set scale", () => {
    expect(stepLine("hex", MILES)).toEqual({ cell: "hex", text: "6 mi" });
    expect(stepLine("square", null)).toBeNull();
  });
});

describe("committing a scale field", () => {
  it("sends a changed scale, and null for a cleared field", () => {
    expect(committedScale("1.5 m", FEET)).toEqual({ kind: "changed", scale: METRES });
    expect(committedScale("  ", FEET)).toEqual({ kind: "changed", scale: null });
  });

  it("sends nothing for text that reads as the scale it holds", () => {
    expect(committedScale("5ft", FEET)).toEqual({ kind: "unchanged" });
    expect(committedScale("", null)).toEqual({ kind: "unchanged" });
  });

  it("refuses text it cannot read", () => {
    expect(committedScale("5", FEET)).toEqual({ kind: "unreadable" });
  });
});

describe("reading world lengths", () => {
  it("reads squares under a square scale, or plain squares", () => {
    expect(lengthText(40, squareReading(FEET))).toBe("20 ft");
    expect(lengthText(40, PLAIN_SQUARES)).toBe("4 sq");
  });

  it("reads hex steps of the hex's longer span times √3/2", () => {
    const tile = hex("t", 0, 0, 40);

    expect(hexStep(tile)).toBeCloseTo(34.641, 3);
    expect(lengthText(60.3, hexReading(tile, null))).toBe("1.74 hex");
    expect(lengthText(60.3, hexReading(tile, MILES))).toBe("10.4 mi");
  });

  it("keeps two decimals below 10, one below 100 and none from there", () => {
    const feet = squareReading(FEET);

    expect(shownAmount(7.5, feet)).toBe(3.75);
    expect(shownAmount(31.8, feet)).toBe(15.9);
    expect(shownAmount(2470, feet)).toBe(1235);
    expect(shownAmount(8, feet)).toBe(4);
    expect(shownAmount(12.6875, feet)).toBe(6.34);
    expect(shownAmount(21.375, squareReading({ amount: 50, unit: "ft" }))).toBe(107);
  });

  it("rounds a length up when asked, an exact one staying", () => {
    expect(shownAmount(37.421, PLAIN_SQUARES, "up")).toBe(3.75);
    expect(shownAmount(37.5, PLAIN_SQUARES, "up")).toBe(3.75);
  });

  it("reads a size with its unit", () => {
    expect(sizeText({ w: 40, h: 30 }, PLAIN_SQUARES)).toBe("4 × 3 sq");
    expect(sizeText({ w: 43.6875, h: 27.125 }, PLAIN_SQUARES)).toBe("4.37 × 2.71 sq");
  });
});

describe("a typed size", () => {
  it("leaves the length it shows as it was", () => {
    expect(typedLength(21.9, 43.74, squareReading(FEET))).toBe(43.74);
  });

  it("stands for its world length to a hundredth of a world unit", () => {
    expect(typedLength(10, 40, squareReading({ amount: 3, unit: "ft" }))).toBe(33.33);
    expect(typedLength(6, undefined, PLAIN_SQUARES)).toBe(60);
  });
});

describe("the scale in force", () => {
  it("is a frame's own, else the chamber's", () => {
    expect(scalesIn(frame("f", 0, 0, 100, 100, {}, { square_scale: METRES }), CHAMBER)).toEqual({ square_scale: METRES, hex_scale: MILES });
    expect(scalesIn(null, CHAMBER)).toEqual(CHAMBER);
  });

  it("reads an object's size in its frame's square scale, through its room", () => {
    const crypt = frame("f", 0, 0, 200, 150, {}, { square_scale: METRES });
    const vault = room("r", 10, 10, 50, 40, { parent: "f" });
    const altar = poi("p", 5, 5, { parent: "r" });
    const objects = objectsOf(crypt, vault, altar);

    expect(sizeReading(vault, objects, CHAMBER)).toEqual(squareReading(METRES));
    expect(sizeReading(altar, objects, CHAMBER)).toEqual(squareReading(METRES));
    expect(sizeReading(crypt, objects, CHAMBER)).toEqual(squareReading(METRES));
  });

  it("reads an object in a hex in the square scale, and a hex in plain squares", () => {
    const tile = hex("t", 0, 0, 80);
    const camp = poi("p", 20, 20, { parent: "t" });
    const objects = objectsOf(tile, camp);

    expect(sizeReading(camp, objects, CHAMBER)).toEqual(squareReading(FEET));
    expect(sizeReading(tile, objects, CHAMBER)).toEqual(PLAIN_SQUARES);
  });

  it("reads a frame that sets none in the chamber's scale", () => {
    const keep = frame("f", 0, 0, 200, 150);

    expect(sizeReading(keep, objectsOf(keep), CHAMBER)).toEqual(squareReading(FEET));
    expect(sizeReading(keep, objectsOf(keep), NO_SCALES)).toEqual(PLAIN_SQUARES);
  });

  it("reads a box being drawn in the smallest frame holding its centre", () => {
    const keep = frame("k", 0, 0, 400, 400, {}, { square_scale: { amount: 10, unit: "ft" } });
    const crypt = frame("c", 20, 20, 200, 150, {}, { square_scale: METRES });
    const objects = objectsOf(keep, crypt);

    expect(drawnSizeReading(room("r", 40, 40, 40, 30), objects, CHAMBER)).toEqual(squareReading(METRES));
    expect(drawnSizeReading(room("r", 300, 300, 40, 30), objects, CHAMBER)).toEqual(squareReading({ amount: 10, unit: "ft" }));
    expect(drawnSizeReading(room("r", 500, 500, 40, 30), objects, CHAMBER)).toEqual(squareReading(FEET));
    expect(drawnSizeReading(frame("n", 40, 40, 40, 30), objects, CHAMBER)).toEqual(squareReading(FEET));
  });
});

describe("a frame's own scales", () => {
  it("are those it carries, null where it follows the chamber", () => {
    expect(ownScales(frame("f", 0, 0, 100, 100, {}, { hex_scale: MILES }))).toEqual({ square_scale: null, hex_scale: MILES });
  });

  it("are set or dropped one at a time, leaving its other props", () => {
    const crypt = frame("f", 0, 0, 100, 100, {}, { square_scale: METRES, hex_scale: MILES });

    expect(withFrameScales(crypt.props, { square_scale: FEET })).toEqual({ ...crypt.props, square_scale: FEET });
    expect(withFrameScales(crypt.props, { square_scale: null })).toEqual({ weight: "fine", dash: "dashed", color: "#4a4036", label: "", hex_scale: MILES });
    expect(withFrameScales(crypt.props, NO_SCALES)).not.toHaveProperty("square_scale");
    expect(withFrameScales(crypt.props, NO_SCALES)).not.toHaveProperty("hex_scale");
  });

  it("list in its legend, the square's first", () => {
    expect(frameLegend(frame("f", 0, 0, 100, 100, {}, { hex_scale: MILES, square_scale: METRES }))).toEqual([
      { cell: "square", text: "1.5 m" },
      { cell: "hex", text: "6 mi" },
    ]);
    expect(frameLegend(frame("f", 0, 0, 100, 100))).toEqual([]);
  });
});

describe("how a ruler reads", () => {
  it("reads squares under the chamber's square scale outside every frame and hex", () => {
    expect(rulerReading({ x: 100, y: 100 }, objectsOf(), CHAMBER)).toEqual(squareReading(FEET));
    expect(rulerReading({ x: 100, y: 100 }, objectsOf(), NO_SCALES)).toEqual(PLAIN_SQUARES);
  });

  it("reads squares under the scale of the smallest frame holding its anchor", () => {
    const keep = frame("k", 10, 10, 280, 150, {}, { square_scale: { amount: 10, unit: "ft" } });
    const crypt = frame("c", 40, 40, 80, 60, {}, { square_scale: METRES });
    const objects = objectsOf(keep, crypt);

    expect(rulerReading({ x: 60, y: 60 }, objects, CHAMBER)).toEqual(squareReading(METRES));
    expect(rulerReading({ x: 200, y: 100 }, objects, CHAMBER)).toEqual(squareReading({ amount: 10, unit: "ft" }));
  });

  it("reads steps of the topmost hex whose outline holds its anchor, under the hex scale in force", () => {
    const low = hex("low", 60, 60, 40);
    const high = hex("high", 60, 60, 60, { z: 2 });
    const objects = objectsOf(low, high);

    expect(rulerReading({ x: 80, y: 77 }, objects, CHAMBER)).toEqual(hexReading(high, MILES));
    expect(rulerReading({ x: 80, y: 77 }, objectsOf(low), { square_scale: FEET, hex_scale: null })).toEqual(hexReading(low, null));
  });

  it("reads squares in a hex box's empty corner", () => {
    expect(rulerReading({ x: 61, y: 61 }, objectsOf(hex("t", 60, 60, 40)), CHAMBER)).toEqual(squareReading(FEET));
  });

  it("reads a hex in a frame under the frame's hex scale", () => {
    const crypt = frame("c", 0, 0, 200, 200, {}, { hex_scale: { amount: 1, unit: "league" } });
    const tile = hex("t", 60, 60, 40);

    expect(rulerReading({ x: 80, y: 77 }, objectsOf(crypt, tile), CHAMBER)).toEqual(hexReading(tile, { amount: 1, unit: "league" }));
  });
});
