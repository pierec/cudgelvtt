// The ruler's measurement: a client-only distance between a reference point and the live pointer, snapped as the
// member's snapping and the board's active guide say. Nothing here is stored or sent.

import { objectCenter } from "./geometry";
import type { GridGuide, Objects } from "./geometry";
import { snappedHexCenter } from "./hex";
import { ATTACH_REACH, attachmentAt } from "./lines";
import type { Reading } from "./scale";
import type { Point } from "./wire";

export interface RulerMeasure {
  // Where the first click landed, snapped as it was clicked; it stays there when snapping toggles.
  from: Point;
  // The live pointer in canvas CSS pixels, resolved against the current view and snapping preference.
  screen: Point;
  // How it reads, fixed as the first click set its anchor ([SCALE-15]).
  reading: Reading;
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
