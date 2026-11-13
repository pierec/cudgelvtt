import { describe, expect, it } from "vitest";

import { RECENT_COLORS, colorsKey, parseColors, withColor } from "../src/state/colors";

describe("remembered colors", () => {
  it("puts a committed color first, ignoring case, without repeating it", () => {
    expect(withColor(["#112233", "#aabbcc"], "#AABBCC")).toEqual(["#aabbcc", "#112233"]);
  });

  it("keeps at most sixteen", () => {
    const many = Array.from({ length: RECENT_COLORS }, (_, index) => `#0000${index.toString(16).padStart(2, "0")}`);

    expect(withColor(many, "#ffffff")).toHaveLength(RECENT_COLORS);
    expect(withColor(many, "#ffffff")[0]).toBe("#ffffff");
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
