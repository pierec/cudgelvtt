import { describe, expect, it } from "vitest";

import { PX_PER_UNIT } from "../src/domain/view";
import { gridLines, MIN_GRID_SPACING } from "../src/render/grid";
import { DEFAULT_PALETTE, paletteOf } from "../src/render/palette";

describe("palette from CSS custom properties", () => {
  it("takes the background from --paper, the grid, outline and text from --ink, the highlight from --flame and the unconfirmed marks from --wet-ink and --blood", () => {
    const tokens: Record<string, string> = { "--paper": " #000001", "--ink": "#000002 ", "--flame": "#000003", "--wet-ink": "#000004", "--blood": "#000005" };
    const palette = paletteOf((property) => tokens[property] ?? "");

    expect(palette).toEqual({ background: "#000001", grid: "#000002", outline: "#000002", text: "#000002", highlight: "#000003", unconfirmed: "#000004", withdrawn: "#000005" });
  });

  it("falls back to the default for a property the page does not define", () => {
    const palette = paletteOf((property) => (property === "--paper" ? "#123456" : ""));

    expect(palette).toEqual({ ...DEFAULT_PALETTE, background: "#123456" });
  });
});

describe("grid lines", () => {
  const unpanned = { x: 0, y: 0, zoom: 1 };
  const tenPixels = 10 / PX_PER_UNIT;

  it("draws a line every grid period from the world origin", () => {
    expect(gridLines(unpanned, 1, 50, 25, tenPixels)).toEqual({ xs: [0, 10, 20, 30, 40], ys: [0, 10, 20] });
  });

  it("follows the pan", () => {
    expect(gridLines({ x: 13, y: -4, zoom: 1 }, 1, 40, 20, tenPixels).xs).toEqual([3, 13, 23, 33]);
    expect(gridLines({ x: 13, y: -4, zoom: 1 }, 1, 40, 20, tenPixels).ys).toEqual([6, 16]);
  });

  it("scales with zoom and pixel ratio", () => {
    expect(gridLines({ x: 5, y: 0, zoom: 2 }, 2, 100, 1, tenPixels).xs).toEqual([10, 50, 90]);
  });

  it("draws every second period while lines would crowd closer than the minimum spacing", () => {
    const zoom = (MIN_GRID_SPACING - 1) / (10 * PX_PER_UNIT);
    const { xs } = gridLines({ x: 0, y: 0, zoom }, 1, 100, 1, 10);

    expect(xs[1]! - xs[0]!).toBeCloseTo(20 * zoom * PX_PER_UNIT);
  });

  it("draws nothing without a positive grid period", () => {
    expect(gridLines(unpanned, 1, 100, 100, 0)).toEqual({ xs: [], ys: [] });
  });
});
