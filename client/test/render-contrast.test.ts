import { describe, expect, it } from "vitest";

import { contrastRatio, relativeLuminance } from "../src/render/contrast";

describe("contrast", () => {
  it("measures relative luminance of hex colors, short or long", () => {
    expect(relativeLuminance("#000")).toBe(0);
    expect(relativeLuminance("#ffffff")).toBeCloseTo(1);
    expect(relativeLuminance("#FF0000")).toBeCloseTo(0.2126);
    expect(relativeLuminance("red")).toBeUndefined();
  });

  it("gives the WCAG contrast ratio either way round", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21);
    expect(contrastRatio("#ffffff", "#000")).toBeCloseTo(21);
    expect(contrastRatio("#777777", "#777777")).toBe(1);
    expect(contrastRatio("#777777", "grey")).toBeUndefined();
  });
});
