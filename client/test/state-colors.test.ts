import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  PASTEL_COLORS,
  RECENT_COLORS,
  colorsKey,
  loadColors,
  parseColors,
  rememberColor,
  swatchColors,
  withColor,
} from "../src/state/colors";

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
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => {
        stored.set(key, value);
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not store the pastel presets", () => {
    const key = colorsKey("/c/ABCDEFGH");

    expect(rememberColor(key, PASTEL_COLORS[1]!)).toEqual([]);
    expect(stored.has(key)).toBe(false);
  });

  it("leaves a recommitted color in place in storage", () => {
    const key = colorsKey("/c/ABCDEFGH");
    rememberColor(key, "#111111");
    rememberColor(key, "#222222");

    expect(rememberColor(key, "#111111")).toEqual(["#222222", "#111111"]);
    expect(loadColors(key)).toEqual(["#222222", "#111111"]);
  });
});
