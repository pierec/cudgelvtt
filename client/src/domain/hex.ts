import type { Size } from "./geometry";
import type { HexOrientation, HexProps, Point } from "./wire";

export const HEX_RATIO = Math.sqrt(3) / 2;

export interface HexGuide {
  kind: "hex";
  orientation: HexOrientation;
  size: number;
}

export function hexGuideOf(hex: Size & { props: HexProps }): HexGuide {
  const { orientation } = hex.props;

  return { kind: "hex", orientation, size: orientation === "flat" ? hex.w : hex.h };
}

export function hexSize(orientation: HexOrientation, size: number): Size {
  return orientation === "flat" ? { w: size, h: size * HEX_RATIO } : { w: size * HEX_RATIO, h: size };
}

export function isHexOrientation(value: unknown): value is HexOrientation {
  return value === "flat" || value === "pointy";
}

export function regularHex(orientation: HexOrientation, { w, h }: Size): boolean {
  const ratio = orientation === "flat" ? h / w : w / h;

  return w > 0 && h > 0 && Math.abs(ratio - HEX_RATIO) <= 1e-9;
}

export function isHexToolSize(size: unknown, orientation: HexOrientation): size is number {
  return typeof size === "number" && Number.isFinite(size) && regularHex(orientation, hexSize(orientation, size));
}

const FLAT_VERTICES = [[0, 0.5], [0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1]] as const;
const POINTY_VERTICES = [[0.5, 0], [1, 0.25], [1, 0.75], [0.5, 1], [0, 0.75], [0, 0.25]] as const;

export function hexVertices(orientation: HexOrientation, { w, h }: Size): Point[] {
  return (orientation === "flat" ? FLAT_VERTICES : POINTY_VERTICES).map(([x, y]) => ({ x: x * w, y: y * h }));
}

// The lattice is easiest to address in staggered columns (flat) or staggered rows (pointy).
// Both the guide and placement use these same steps and the cell whose top-left is world zero.
export function hexLattice(orientation: HexOrientation, { w, h }: Size) {
  const flat = orientation === "flat";

  return {
    center: { x: w / 2, y: h / 2 },
    neighbor: flat ? { x: w * 0.75, y: h / 2 } : { x: w / 2, y: h * 0.75 },
    major: flat ? w * 0.75 : h * 0.75,
    minor: flat ? h : w,
    inWorld: (major: number, minor: number): Point => flat ? { x: major, y: minor } : { x: minor, y: major },
  };
}

// Search the two bracketing columns/rows and the two bracketing centers on each. A farther column/row
// is at least 3/4 of a cell size away; the closest column/row always has a center within that distance.
export function snappedHexCenter(point: Point, { orientation, size }: HexGuide): Point {
  const lattice = hexLattice(orientation, hexSize(orientation, 1));
  const { center, major, minor, inWorld } = lattice;
  const normalized = inWorld(point.x / size - center.x, point.y / size - center.y);
  const column = Math.floor(normalized.x / major);
  if (!Number.isSafeInteger(column) || Math.abs(normalized.y / minor) >= Number.MAX_SAFE_INTEGER) {
    return point;
  }

  let best: Point | undefined;
  let distance = Infinity;
  for (let step = 0; step <= 1; step += 1) {
    const index = column + step;
    const stagger = (Math.abs(index % 2) * minor) / 2;
    const row = Math.floor((normalized.y - stagger) / minor);
    for (let next = 0; next <= 1; next += 1) {
      const x = index * major;
      const y = stagger + (row + next) * minor;
      const away = (x - normalized.x) ** 2 + (y - normalized.y) ** 2;
      const candidate = inWorld(x, y);
      const tie = Math.abs(away - distance) <= 4 * Number.EPSILON;
      if (!best || (tie ? candidate.y < best.y || (candidate.y === best.y && candidate.x < best.x) : away < distance)) {
        best = candidate;
        distance = away;
      }
    }
  }

  return best ? { x: (best.x + center.x) * size, y: (best.y + center.y) * size } : point;
}
