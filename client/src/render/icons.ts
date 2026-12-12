// The outline of each POI icon inside the unit circle around its centre, y pointing down, shared by the canvas and the
// icon picker's samples. Every shape is a closed polygon except the circle, whose `radius` is given instead. The star
// and the triangle reach the circle, and the compact shapes sit inside it, so that none reads smaller than another.

import type { PoiIcon, Point } from "../domain/wire";

export type IconOutline = { polygon: Point[] } | { radius: number };

const CIRCLE_RADIUS = 0.76;
const SQUARE_HALF = 0.66;
const DIAMOND_REACH = 0.94;
const TRIANGLE_REACH = 0.97;
const TRIANGLE_DROP = 0.05;
const STAR_POINTS = 5;
const STAR_REACH = 0.97;
const STAR_INNER_RATIO = 0.46;
const STAR_DROP = 0.03;
const CROSS_HALF_WIDTH = 0.2;
const CROSS_REACH = 0.68;

export function iconOutline(icon: PoiIcon): IconOutline {
  switch (icon) {
    case "circle":
      return { radius: CIRCLE_RADIUS };
    case "square":
      return { polygon: square(SQUARE_HALF) };
    case "diamond":
      return { polygon: aroundCentre(4, [DIAMOND_REACH], 0) };
    case "triangle":
      return { polygon: aroundCentre(3, [TRIANGLE_REACH], TRIANGLE_DROP) };
    case "star":
      return { polygon: aroundCentre(STAR_POINTS, [STAR_REACH, STAR_REACH * STAR_INNER_RATIO], STAR_DROP) };
    case "cross":
      return { polygon: saltire(CROSS_HALF_WIDTH, CROSS_REACH) };
  }
}

// The icon's outline drawn `half` wide on each side of `center`: polygon vertices, or a circle's radius.
export function placedIconOutline(icon: PoiIcon, center: Point, half: number): IconOutline {
  const outline = iconOutline(icon);

  if ("radius" in outline) {
    return { radius: outline.radius * half };
  }

  return { polygon: outline.polygon.map((vertex) => ({ x: center.x + vertex.x * half, y: center.y + vertex.y * half })) };
}

// An icon's sample as an SVG path in the unit circle around its centre.
export function iconPath(icon: PoiIcon): string {
  const outline = iconOutline(icon);

  if ("radius" in outline) {
    const r = outline.radius;

    return `M ${-r} 0 A ${r} ${r} 0 1 0 ${r} 0 A ${r} ${r} 0 1 0 ${-r} 0 Z`;
  }

  return `M ${outline.polygon.map((point) => `${point.x.toFixed(3)} ${point.y.toFixed(3)}`).join(" L ")} Z`;
}

function square(half: number): Point[] {
  return [{ x: -half, y: -half }, { x: half, y: -half }, { x: half, y: half }, { x: -half, y: half }];
}

// `points` tips, the first pointing up, alternating through `radii`, lowered by `drop` so the shape sits optically
// centred.
function aroundCentre(points: number, radii: readonly number[], drop: number): Point[] {
  const count = points * radii.length;

  return Array.from({ length: count }, (_, index) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
    const radius = radii[index % radii.length]!;

    return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) + drop };
  });
}

// An X of two bars `halfWidth` thick on each side of its diagonals, whose middles reach `reach` along each axis.
function saltire(halfWidth: number, reach: number): Point[] {
  const w = halfWidth / Math.SQRT2;
  const r = reach;

  return [
    { x: 0, y: -2 * w },
    { x: r - w, y: -r - w },
    { x: r + w, y: -r + w },
    { x: 2 * w, y: 0 },
    { x: r + w, y: r - w },
    { x: r - w, y: r + w },
    { x: 0, y: 2 * w },
    { x: -r + w, y: r + w },
    { x: -r - w, y: r - w },
    { x: -2 * w, y: 0 },
    { x: -r - w, y: -r + w },
    { x: -r + w, y: -r - w },
  ];
}
