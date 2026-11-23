import { beforeEach, describe, expect, it } from "vitest";

import {
  LINE_INKS,
  PASTEL_COLORS,
  RECENT_COLORS,
  colorGroupOf,
  colorsKey,
  loadColors,
  parseColors,
  presetsOf,
  rememberColor,
  swatchColors,
  withColor,
} from "../src/state/colors";
import type { Storage } from "../src/state/ports";

describe("remembered colors", () => {
  it("keeps a recommitted color in place, ignoring case", () => {
    expect(withColor(["#112233", "#aabbcc"], "#AABBCC")).toEqual(["#112233", "#aabbcc"]);
  });

  it("puts a new color first and keeps at most sixteen", () => {
    const many = Array.from({ length: RECENT_COLORS }, (_, index) => `#0000${index.toString(16).padStart(2, "0")}`);

    expect(withColor(many, "#ffffff")).toHaveLength(RECENT_COLORS);
    expect(withColor(many, "#ffffff")[0]).toBe("#ffffff");
    expect(withColor(many, "#ffffff")).not.toContain("#00000f");
  });

  it("reads only valid, distinct colors from storage", () => {
    expect(parseColors(JSON.stringify(["#ABCDEF", "red", "#abcdef", 7, "#123456"]))).toEqual(["#abcdef", "#123456"]);
    expect(parseColors("not json")).toEqual([]);
    expect(parseColors(null)).toEqual([]);
    expect(parseColors(JSON.stringify({ color: "#123456" }))).toEqual([]);
  });

  it("keys them by chamber", () => {
    expect(colorsKey("/c/ABCDEFGH")).not.toBe(colorsKey("/c/HGFEDCBA"));
  });
});

describe("swatches", () => {
  it("opens with the sixteen pastels", () => {
    expect(swatchColors([])).toEqual(PASTEL_COLORS);
  });

  it("puts committed colors first and fills with pastels", () => {
    expect(swatchColors(["#aa0000"])).toEqual(["#aa0000", ...PASTEL_COLORS.slice(0, RECENT_COLORS - 1)]);
    expect(swatchColors(Array.from({ length: RECENT_COLORS }, (_, index) => `#${index.toString(16).padStart(6, "0")}`))).toHaveLength(
      RECENT_COLORS,
    );
  });

  it("does not repeat a pastel held in storage", () => {
    expect(swatchColors(["#edbbbb"])).toEqual(["#edbbbb", ...PASTEL_COLORS.filter((color) => color !== "#edbbbb")]);
  });
});

describe("stored colors", () => {
  const stored = new Map<string, string>();

  beforeEach(() => {
    stored.clear();
  });

  const storage: Storage = {
    get: (key) => stored.get(key) ?? null,
    set: (key, value) => !!stored.set(key, value),
  };

  it("keeps nothing when the storage refuses the write", () => {
    const refusing: Storage = { get: () => null, set: () => false };

    expect(rememberColor(refusing, colorsKey("/c/ABCDEFGH"), "#111111")).toEqual([]);
  });

  it("does not store the pastel presets", () => {
    const key = colorsKey("/c/ABCDEFGH");

    expect(rememberColor(storage, key, PASTEL_COLORS[1]!)).toEqual([]);
    expect(stored.has(key)).toBe(false);
  });

  it("leaves a recommitted color in place in storage", () => {
    const key = colorsKey("/c/ABCDEFGH");
    rememberColor(storage, key, "#111111");
    rememberColor(storage, key, "#222222");

    expect(rememberColor(storage, key, "#111111")).toEqual(["#222222", "#111111"]);
    expect(loadColors(storage, key)).toEqual(["#222222", "#111111"]);
  });

  it("stores a preset of the other group, which its row does not show", () => {
    const key = colorsKey("/c/ABCDEFGH", "line");

    expect(rememberColor(storage, key, PASTEL_COLORS[1]!, presetsOf("line"))).toEqual([PASTEL_COLORS[1]]);
    expect(rememberColor(storage, colorsKey("/c/ABCDEFGH"), LINE_INKS[2]!)).toEqual([LINE_INKS[2]]);
  });

  it("stores its own preset first once committed colors have pushed it out of the row", () => {
    const key = colorsKey("/c/ABCDEFGH");
    const full = Array.from({ length: RECENT_COLORS }, (_, index) => `#${(index + 1).toString(16).padStart(6, "0")}`);
    for (const color of [...full].reverse()) {
      rememberColor(storage, key, color);
    }

    expect(loadColors(storage, key)).toEqual(full);
    expect(rememberColor(storage, key, PASTEL_COLORS[0]!)).toEqual([PASTEL_COLORS[0], ...full.slice(0, RECENT_COLORS - 1)]);
  });

  it("does not store the line inks for a line", () => {
    const key = colorsKey("/c/ABCDEFGH", "line");

    expect(rememberColor(storage, key, LINE_INKS[3]!, presetsOf("line"))).toEqual([]);
    expect(stored.has(key)).toBe(false);
  });

  it("keeps the colors committed for lines apart from those for rooms and POIs", () => {
    const fills = colorsKey("/c/ABCDEFGH", colorGroupOf("poi"));
    const lines = colorsKey("/c/ABCDEFGH", colorGroupOf("line"));
    rememberColor(storage, lines, "#aa0000", presetsOf("line"));

    expect(fills).toBe(colorsKey("/c/ABCDEFGH", colorGroupOf("room")));
    expect(loadColors(storage, fills)).toEqual([]);
    expect(loadColors(storage, lines)).toEqual(["#aa0000"]);
  });
});

describe("line swatches", () => {
  it("fills a line's swatch row with the line inks", () => {
    expect(swatchColors([], presetsOf("line"))).toEqual(LINE_INKS);
    expect(swatchColors(["#aa0000"], presetsOf("line"))).toEqual(["#aa0000", ...LINE_INKS.slice(0, RECENT_COLORS - 1)]);
  });
});
