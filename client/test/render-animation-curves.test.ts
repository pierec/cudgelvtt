import { describe, expect, it } from "vitest";

import { appearAlpha, fadeAlpha, progress, slideRemaining } from "../src/render/animation/curves";

describe("fade", () => {
  it("starts at its peak", () => {
    expect(fadeAlpha(0.8, progress(0, 1000, 0))).toBeCloseTo(0.8);
  });

  it("eases out, losing most of its strength early", () => {
    expect(fadeAlpha(0.8, progress(0, 1000, 500))).toBeCloseTo(0.2);
  });

  it("has strength left until its duration is over", () => {
    expect(fadeAlpha(0.8, progress(0, 1000, 999))).toBeGreaterThan(0);
  });
});

describe("progress", () => {
  it("holds at nothing before the start and at all once the duration is over", () => {
    expect(progress(100, 1000, 50)).toBe(0);
    expect(progress(100, 1000, 600)).toBe(0.5);
    expect(progress(100, 1000, 5000)).toBe(1);
  });
});

describe("appearing and sliding", () => {
  it("fades a new object in from nothing", () => {
    expect(appearAlpha(0)).toBe(0);
    expect(appearAlpha(0.5)).toBeCloseTo(0.75);
  });

  it("slides a moved object in from the whole offset, decelerating", () => {
    expect(slideRemaining(0)).toBe(1);
    expect(slideRemaining(0.5)).toBeCloseTo(0.125);
  });
});
