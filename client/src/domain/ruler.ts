// The ruler's measurement: a client-only distance between a reference point and the live pointer, snapped as the
// member's snapping and the board's active guide say. Nothing here is stored or sent.

import { objectCenter } from "./geometry";
import type { GridGuide, Objects } from "./geometry";
import { snappedHexCenter } from "./hex";
import { ATTACH_REACH, attachmentAt } from "./lines";
import type { Point } from "./wire";

export interface RulerMeasure {
  // Where the first click landed, snapped as it was clicked; it stays there when snapping toggles.
  from: Point;
  // The live pointer in canvas CSS pixels, resolved against the current view and snapping preference.
  screen: Point;
}

// The center of the square guide's cell nearest `point`: cell centers sit half a period in from the grid lines.
export function cellCenter(point: Point, period: number): Point {
  const half = period / 2;

  return {
    x: Math.round((point.x - half) / period) * period + half,
    y: Math.round((point.y - half) / period) * period + half,
  };
}

// Where the ruler's moving end lands with snapping on: an object's center when one is in reach, as a line end
// attaches ([LINE-5], [LINE-5b]), else the active guide's nearest cell center — a square's, or a hex's per [HEX-7].
export function rulerEnd(pointer: Point, objects: Objects, guide: GridGuide, dot: number): Point {
  const object = attachmentAt(objects, pointer, ATTACH_REACH, dot);

  if (object) {
    return objectCenter(object, objects);
  }

  return guide.kind === "hex" ? snappedHexCenter(pointer, guide) : cellCenter(pointer, guide.period);
}

export function rulerDistance(from: Point, to: Point): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

// The distance ceilinged to two decimals: 37.421 reads 37.43, an exact 37.42 stays 37.42. The slack keeps a distance
// that is exact in the world but a hair above in floating point from ceilinging up.
export function rulerText(distance: number): string {
  return (Math.ceil(distance * 100 - 1e-9) / 100).toFixed(2);
}
