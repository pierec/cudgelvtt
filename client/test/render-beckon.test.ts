import { describe, expect, it } from "vitest";

import { HALO_FADES } from "../src/render/animation/curves";
import { beckonGlow, drawnTarget, NO_GLOW, pulse } from "../src/render/beckon";
import { layout } from "../src/render/layout";
import { line, note, objectsOf, room } from "./domain-fixtures";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

function itemOf(id: string, ...objects: Parameters<typeof objectsOf>) {
  const item = layout(objectsOf(...objects), textMeasure).find((each) => each.id === id);
  if (!item) {
    throw new Error(`no item ${id}`);
  }

  return item;
}

describe("a beckoned object's world box", () => {
  it("places an object in a room in the world", () => {
    const hall = room("hall", 100, 40, 100, 80);
    const cell = note("cell", 10, 10, { parent: "hall", w: 20, h: 20 });

    expect(drawnTarget(itemOf("cell", hall, cell))).toEqual({ id: "cell", x: 110, y: 50, w: 20, h: 20 });
  });

  it("bounds a line's drawn path", () => {
    const hall = room("hall", 100, 40, 100, 80);
    const rope = line("rope", 10, 20, [{ dx: 0, dy: 0 }, { dx: 50, dy: 30 }], { parent: "hall" });
    const target = drawnTarget(itemOf("rope", hall, rope));

    expect(target.id).toBe("rope");
    expect(target.x).toBeCloseTo(110);
    expect(target.y).toBeCloseTo(60);
    expect(target.w).toBeCloseTo(50);
    expect(target.h).toBeCloseTo(30);
  });

  it("bounds a rotated object's corners", () => {
    const target = drawnTarget(itemOf("r", room("r", 0, 0, 20, 20, { rot: 45 })));
    const half = Math.SQRT2 * 10;

    expect(target.x).toBeCloseTo(10 - half);
    expect(target.w).toBeCloseTo(2 * half);
  });
});

describe("a beckon light's pulse", () => {
  const { duration, peak } = HALO_FADES.full;

  it("starts at the changed-object halo's peak and starts again each time it fades", () => {
    expect(pulse(1000, 1000)).toBeCloseTo(peak);
    expect(pulse(1000, 1000 + duration / 2)).toBeLessThan(peak);
    expect(pulse(1000, 1000 + duration)).toBeCloseTo(peak);
    expect(pulse(1000, 1000 + 3 * duration + 1)).toBeCloseTo(pulse(1000, 1001));
  });

  it("pulses each light on its own phase", () => {
    const glow = beckonGlow(
      [
        { target: { id: "a", x: 0, y: 0, w: 1, h: 1 }, since: 0 },
        { target: { x: 5, y: 6, w: 0, h: 0 }, since: duration / 2 },
      ],
      duration / 2,
    );

    expect(glow.halos.get("a")).toBeCloseTo(pulse(0, duration / 2));
    expect(glow.spots).toEqual([{ x: 5, y: 6, halo: peak }]);
  });

  it("glows nothing with nothing lit", () => {
    expect(beckonGlow([], 0)).toBe(NO_GLOW);
  });
});
