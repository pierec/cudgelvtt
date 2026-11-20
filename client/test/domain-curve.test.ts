import { describe, expect, it } from "vitest";

import { cubicAt, distanceToPath, fittedKnots, sampleCubic, sampleSpline, splineCubics } from "../src/domain/curve";
import { pathLength } from "../src/domain/geometry";

describe("spline through points", () => {
  it("passes through every point it is given", () => {
    const knots = [
      { x: 0, y: 0 },
      { x: 100, y: 80 },
      { x: 220, y: -40 },
      { x: 300, y: 10 },
    ];
    const { path } = sampleSpline(knots);

    for (const knot of knots) {
      expect(path).toContainEqual(knot);
    }
  });

  it("draws two points as one straight segment", () => {
    expect(sampleSpline([{ x: 0, y: 0 }, { x: 50, y: 50 }]).path).toEqual([{ x: 0, y: 0 }, { x: 50, y: 50 }]);
  });

  it("leaves no corner at a bend: both spans meet along one tangent", () => {
    const [first, second] = splineCubics([{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 200, y: 0 }]);
    const into = { x: first![3].x - first![2].x, y: first![3].y - first![2].y };
    const out = { x: second![1].x - second![0].x, y: second![1].y - second![0].y };

    expect(into.x * out.y - into.y * out.x).toBeCloseTo(0, 9);
    expect(into.x * out.x + into.y * out.y).toBeGreaterThan(0);
  });

  it("does not loop or overshoot wildly between unevenly spaced points", () => {
    const { path } = sampleSpline([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 300, y: 0 }, { x: 305, y: 100 }]);

    expect(Math.min(...path.map((point) => point.x))).toBeGreaterThan(-5);
    expect(Math.max(...path.map((point) => point.x))).toBeLessThan(320);
  });

  it("samples a span more finely the longer it is, within bounds", () => {
    const short = sampleCubic([{ x: 0, y: 0 }, { x: 5, y: 10 }, { x: 10, y: 10 }, { x: 15, y: 0 }]);
    const long = sampleCubic([{ x: 0, y: 0 }, { x: 500, y: 1000 }, { x: 1000, y: 1000 }, { x: 1500, y: 0 }]);

    expect(short.length).toBeGreaterThanOrEqual(3);
    expect(long.length).toBeGreaterThan(short.length);
    expect(long.length).toBeLessThanOrEqual(65);
  });

  it("tells where each span begins along the sampled path", () => {
    const { path, spanStarts } = sampleSpline([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }]);

    expect(spanStarts[0]).toBe(0);
    expect(spanStarts[1]).toBeGreaterThan(90);
    expect(spanStarts[1]).toBeLessThan(pathLength(path));
  });

  it("evaluates a cubic at its ends", () => {
    const cubic = [{ x: 0, y: 0 }, { x: 1, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 0 }] as const;

    expect(cubicAt([...cubic], 0)).toEqual({ x: 0, y: 0 });
    expect(cubicAt([...cubic], 1)).toEqual({ x: 4, y: 0 });
  });
});

describe("fitting a stroke", () => {
  const wave = Array.from({ length: 161 }, (_, step) => {
    const t = step / 160;
    return { x: 640 * t, y: 70 * Math.sin(t * 2 * Math.PI + 0.6) + 1.5 * Math.sin(step * 2.3) };
  });

  it("comes down to no knots for a wobbly straight stroke", () => {
    const wobble = Array.from({ length: 40 }, (_, step) => ({ x: step * 10, y: step % 2 ? 3 : -3 }));

    expect(fittedKnots(wobble, 8, 32)).toEqual([]);
  });

  it("bends a smooth wave through few of its points, the curve staying within tolerance", () => {
    const knots = fittedKnots(wave, 8, 32);
    const { path } = sampleSpline([wave[0]!, ...knots, wave.at(-1)!]);

    expect(knots.length).toBeGreaterThan(0);
    expect(knots.length).toBeLessThanOrEqual(4);
    expect(Math.max(...wave.map((point) => distanceToPath(path, point)))).toBeLessThanOrEqual(8);
  });

  it("keeps its knots in stroke order", () => {
    const knots = fittedKnots(wave, 2, 32);
    const xs = knots.map((knot) => knot.x);

    expect(xs).toEqual([...xs].sort((a, b) => a - b));
  });

  it("takes no more knots than it may", () => {
    expect(fittedKnots(wave, 0.01, 3)).toHaveLength(3);
  });

  it("neither bends at nor fits points it is told to ignore", () => {
    const hook = [{ x: 0, y: 0 }, { x: 50, y: 60 }, { x: 100, y: 0 }, { x: 300, y: 0 }];

    expect(fittedKnots(hook, 4, 32, (point) => point.x < 120)).toEqual([]);
  });
});
