// Smooth curves through points, and the few points a drawn stroke comes down to.

import { pathLength, pointAlong } from "./geometry";
import { PX_PER_UNIT } from "./view";
import type { Point } from "./wire";

// World units between samples along a span, 3 CSS pixels at 100%; each span takes at least two and at most MAX_SPAN_SAMPLES.
const SAMPLE_STEP = 3 / PX_PER_UNIT;
const MAX_SPAN_SAMPLES = 64;
const EPSILON = 1e-9;

export type Cubic = [Point, Point, Point, Point];

function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function reflected(through: Point, point: Point): Point {
  return { x: 2 * through.x - point.x, y: 2 * through.y - point.y };
}

// The control point leaving `from` toward `to` of a centripetal Catmull-Rom span, `before` being the point ahead
// of `from`; `from` itself when the knots coincide.
function control(before: Point, from: Point, to: Point): Point {
  const d1 = Math.sqrt(distance(before, from));
  const d2 = Math.sqrt(distance(from, to));

  if (d1 < EPSILON || d2 < EPSILON) {
    return from;
  }

  const scale = 3 * d1 * (d1 + d2);
  const weight = 2 * d1 * d1 + 3 * d1 * d2 + d2 * d2;

  return {
    x: (d1 * d1 * to.x - d2 * d2 * before.x + weight * from.x) / scale,
    y: (d1 * d1 * to.y - d2 * d2 * before.y + weight * from.y) / scale,
  };
}

// The cubic Béziers of the centripetal Catmull-Rom spline through `points`, one per span, the first and last spans
// leaving their end toward a mirrored neighbour so the curve starts along its first span.
export function splineCubics(points: readonly Point[]): Cubic[] {
  const cubics: Cubic[] = [];

  for (let index = 0; index + 1 < points.length; index += 1) {
    const from = points[index]!;
    const to = points[index + 1]!;
    const before = points[index - 1] ?? reflected(from, to);
    const after = points[index + 2] ?? reflected(to, from);

    cubics.push([from, control(before, from, to), control(after, to, from), to]);
  }

  return cubics;
}

export function cubicAt([p0, p1, p2, p3]: Cubic, t: number): Point {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;

  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
}

// A span sampled into a polyline from its start to its end, both included; a straight span is just its ends.
export function sampleCubic(cubic: Cubic): Point[] {
  const [p0, p1, p2, p3] = cubic;
  const hull = distance(p0, p1) + distance(p1, p2) + distance(p2, p3);

  if (hull - distance(p0, p3) <= EPSILON * Math.max(1, hull)) {
    return [p0, p3];
  }

  const count = Math.min(MAX_SPAN_SAMPLES, Math.max(2, Math.ceil(hull / SAMPLE_STEP)));

  return Array.from({ length: count + 1 }, (_, step) => (step === 0 ? p0 : step === count ? p3 : cubicAt(cubic, step / count)));
}

// The spline through `points` as one polyline, and where along it, by length, each span after the first begins.
export function sampleSpline(points: readonly Point[]): { path: Point[]; spanStarts: number[] } {
  const path: Point[] = [];
  const spanStarts: number[] = [];
  let walked = 0;

  for (const cubic of splineCubics(points)) {
    const samples = sampleCubic(cubic);
    spanStarts.push(walked);

    if (path.length > 0) {
      samples.shift();
    }

    let previous = path[path.length - 1] ?? samples[0]!;
    for (const sample of samples) {
      walked += distance(previous, sample);
      path.push(sample);
      previous = sample;
    }
  }

  return { path: path.length > 0 ? path : [...points], spanStarts };
}

function segmentDistance(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length));

  return Math.hypot(a.x + t * dx - point.x, a.y + t * dy - point.y);
}

// The unit normal, to the left of the path's direction, at its vertex `index`, taken across the nearest neighbours
// that lie apart; undefined on a path with no length.
function normalAt(path: readonly Point[], index: number): Point | undefined {
  for (let reach = 1; reach < path.length; reach += 1) {
    const before = path[Math.max(0, index - reach)]!;
    const after = path[Math.min(path.length - 1, index + reach)]!;
    const length = distance(before, after);

    if (length > EPSILON) {
      return { x: -(after.y - before.y) / length, y: (after.x - before.x) / length };
    }
  }

  return undefined;
}

// `path` moved `offset` world units to its left, or to its right for a negative offset, vertex by vertex.
export function offsetPath(path: readonly Point[], offset: number): Point[] {
  return path.map((point, index) => {
    const normal = normalAt(path, index);

    return normal ? { x: point.x + normal.x * offset, y: point.y + normal.y * offset } : { ...point };
  });
}

// Two segments `length` long, each crossing `path` at right angles: the first `fraction` of the way along it, and the
// last as far from its other end, though never nearer an end than `inset` allows on a long path, nor past a fifth of
// a short one. None on a path with no length.
export function endTicks(path: readonly Point[], fraction: number, inset: number, length: number): [Point, Point][] {
  const total = pathLength(path);
  if (total <= EPSILON) {
    return [];
  }

  const along = Math.max(fraction * total, Math.min(inset, total / 5));
  const reach = Math.min(total / 8, length / 2);

  return [along, total - along].map((at) => {
    const point = pointAlong(path, at);
    const before = pointAlong(path, Math.max(0, at - reach));
    const after = pointAlong(path, Math.min(total, at + reach));
    const span = distance(before, after);
    const normal = span > EPSILON ? { x: -(after.y - before.y) / span, y: (after.x - before.x) / span } : { x: 0, y: 1 };
    const half = length / 2;

    return [
      { x: point.x - normal.x * half, y: point.y - normal.y * half },
      { x: point.x + normal.x * half, y: point.y + normal.y * half },
    ];
  });
}

// How far a point lies from the nearest segment of a polyline.
export function distanceToPath(path: readonly Point[], point: Point): number {
  let nearest = path.length === 1 ? distance(path[0]!, point) : Infinity;

  for (let index = 1; index < path.length; index += 1) {
    nearest = Math.min(nearest, segmentDistance(point, path[index - 1]!, path[index]!));
  }

  return nearest;
}

// The fewest of a stroke's own points, at most `most`, that the spline from its first point through them to its last
// must pass through to stay within `tolerance` of every point of it, chosen greedily where the spline strays
// farthest. Points `ignored` neither count as strayed from nor become knots.
export function fittedKnots(stroke: readonly Point[], tolerance: number, most: number, ignored: (point: Point) => boolean = () => false): Point[] {
  const kept = [0, stroke.length - 1];

  while (stroke.length > 2 && kept.length - 2 < most) {
    const { path } = sampleSpline(kept.map((index) => stroke[index]!));
    let worst = -1;
    let reach = tolerance;

    stroke.forEach((point, index) => {
      const away = ignored(point) ? 0 : distanceToPath(path, point);
      if (away > reach) {
        worst = index;
        reach = away;
      }
    });

    if (worst < 0) {
      break;
    }

    kept.splice(kept.findIndex((index) => index > worst), 0, worst);
  }

  return kept.slice(1, -1).map((index) => stroke[index]!);
}
