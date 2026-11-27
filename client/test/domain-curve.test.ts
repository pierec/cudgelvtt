import { describe, expect, it } from "vitest";

import { cubicAt, distanceToPath, endTicks, fittedKnots, offsetPath, sampleCubic, sampleSpline, splineCubics } from "../src/domain/curve";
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

describe("line decorations", () => {
  const straight = [{ x: 0, y: 0 }, { x: 100, y: 0 }];

  it("offsets a straight path to its left and its right", () => {
    expect(offsetPath(straight, 4)).toEqual([{ x: 0, y: 4 }, { x: 100, y: 4 }]);
    expect(offsetPath(straight, -4)).toEqual([{ x: 0, y: -4 }, { x: 100, y: -4 }]);
  });

  it("keeps a curved path's offset at one distance from it", () => {
    const curved = sampleSpline([{ x: 0, y: 0 }, { x: 100, y: 50 }, { x: 200, y: 0 }]).path;
    const offset = offsetPath(curved, 4);

    expect(offset).toHaveLength(curved.length);
    for (const point of offset) {
      expect(distanceToPath(curved, point)).toBeCloseTo(4, 1);
    }
  });

  it("offsets a vertex repeated on the path along its neighbours", () => {
    const repeated = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }];

    expect(offsetPath(repeated, 2).map((point) => point.y)).toEqual([2, 2, 2, 2]);
  });

  it("crosses a path with a tick near each end, the first end's first", () => {
    expect(endTicks(straight, 0.12, 5, 8)).toEqual([
      [{ x: 12, y: -4 }, { x: 12, y: 4 }],
      [{ x: 88, y: -4 }, { x: 88, y: 4 }],
    ]);
  });

  it("insets a short path's ticks from its ends, within its outer fifths", () => {
    expect(endTicks([{ x: 0, y: 0 }, { x: 30, y: 0 }], 0.12, 5, 8).map((tick) => tick[0].x)).toEqual([5, 25]);
    expect(endTicks([{ x: 0, y: 0 }, { x: 10, y: 0 }], 0.12, 5, 8).map((tick) => tick[0].x)).toEqual([2, 8]);
  });

  it("crosses a curve at right angles", () => {
    const curved = sampleSpline([{ x: 0, y: 0 }, { x: 100, y: 50 }, { x: 200, y: 0 }]).path;
    const [first] = endTicks(curved, 0.12, 5, 8);
    const middle = { x: (first![0].x + first![1].x) / 2, y: (first![0].y + first![1].y) / 2 };
    const ahead = curved.find((point) => Math.hypot(point.x - middle.x, point.y - middle.y) > 2)!;
    const tangent = { x: ahead.x - middle.x, y: ahead.y - middle.y };
    const across = { x: first![1].x - first![0].x, y: first![1].y - first![0].y };
    const cosine = (tangent.x * across.x + tangent.y * across.y) / (Math.hypot(tangent.x, tangent.y) * Math.hypot(across.x, across.y));

    expect(distanceToPath(curved, middle)).toBeCloseTo(0, 6);
    expect(Math.abs(cosine)).toBeLessThan(0.05);
  });

  it("places no ticks on a path with no length", () => {
    expect(endTicks([{ x: 0, y: 0 }, { x: 0, y: 0 }], 0.12, 5, 8)).toEqual([]);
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
