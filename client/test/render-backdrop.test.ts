import { describe, expect, it } from "vitest";

import { gridLines, MIN_GRID_SPACING } from "../src/render/grid";
import { DEFAULT_PALETTE, paletteOf } from "../src/render/palette";
import { labelPlate } from "../src/render/plate";

describe("palette from CSS custom properties", () => {
  it("takes the background from --void and the grid from --ash", () => {
    const tokens: Record<string, string> = { "--void": " #000001", "--ash": "#000002 ", "--ink": "#000003", "--bone": "#000004" };
    const palette = paletteOf((property) => tokens[property] ?? "");

    expect(palette).toEqual({ background: "#000001", grid: "#000002", outline: "#000002", text: "#000003", plate: "#000004" });
  });

  it("falls back to the default for a property the page does not define", () => {
    const palette = paletteOf((property) => (property === "--void" ? "#123456" : ""));

    expect(palette).toEqual({ ...DEFAULT_PALETTE, background: "#123456" });
  });
});

describe("grid lines", () => {
  const unpanned = { x: 0, y: 0, zoom: 1 };

  it("draws a line every grid period from the world origin", () => {
    expect(gridLines(unpanned, 1, 50, 25, 10)).toEqual({ xs: [0, 10, 20, 30, 40], ys: [0, 10, 20] });
  });

  it("follows the pan", () => {
    expect(gridLines({ x: 13, y: -4, zoom: 1 }, 1, 40, 20, 10).xs).toEqual([3, 13, 23, 33]);
    expect(gridLines({ x: 13, y: -4, zoom: 1 }, 1, 40, 20, 10).ys).toEqual([6, 16]);
  });

  it("scales with zoom and pixel ratio", () => {
    expect(gridLines({ x: 5, y: 0, zoom: 2 }, 2, 100, 1, 10).xs).toEqual([10, 50, 90]);
  });

  it("draws every second period while lines would crowd closer than the minimum spacing", () => {
    const zoom = (MIN_GRID_SPACING - 1) / 10;
    const { xs } = gridLines({ x: 0, y: 0, zoom }, 1, 100, 1, 10);

    expect(xs[1]! - xs[0]!).toBeCloseTo(20 * zoom);
  });

  it("draws nothing without a positive grid period", () => {
    expect(gridLines(unpanned, 1, 100, 100, 0)).toEqual({ xs: [], ys: [] });
  });
});

describe("label plates", () => {
  it("centers a plate on the label, padded by a quarter of the font size", () => {
    expect(labelPlate({ x: 100, y: 50 }, 40, 16)).toEqual({ x: 76, y: 40, w: 48, h: 20 });
  });

  it("scales the padding with the font size", () => {
    expect(labelPlate({ x: 0, y: 0 }, 0, 8)).toEqual({ x: -2, y: -5, w: 4, h: 10 });
  });
});
