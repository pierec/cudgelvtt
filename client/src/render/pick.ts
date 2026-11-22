// Hit-testing against the render list, in world coordinates.

import { distanceToPath } from "../domain/curve";
import { outlineContains } from "../domain/geometry";
import type { Outline } from "../domain/geometry";
import type { Point } from "../domain/wire";
import { outlinePoints } from "./layout";
import type { RenderItem } from "./layout";

// How close, in CSS pixels, a press must be to a corner to grab its resize handle.
export const HANDLE_REACH = 8;

// How far, in CSS pixels, beyond a line's drawn width a click still hits it; generous, since most lines are hairlines.
export const LINE_REACH = 6;

// The topmost item under a world point. A line is hit within `lineReach` of its drawn width.
export function entryAt(renderList: readonly RenderItem[], point: Point, lineReach = 0): RenderItem | undefined {
  for (let index = renderList.length - 1; index >= 0; index -= 1) {
    const item = renderList[index];
    if (item && itemHit(item, point, lineReach)) {
      return item;
    }
  }

  return undefined;
}

function itemHit(item: RenderItem, point: Point, lineReach: number): boolean {
  if (item.kind === "line") {
    return distanceToPath(item.path, point) <= item.width / 2 + lineReach;
  }

  const outline: Outline =
    (item.kind === "room" || item.kind === "poi") && item.radii
      ? { center: item.center, rot: item.rot, radii: item.radii }
      : { polygon: outlinePoints(item) };

  return outlineContains(outline, point);
}

// The corner of an item whose handle lies within `reach` of the point, nearest first; -1 for none.
// The reach never exceeds half the distance from a corner to the center, so a small object keeps a body to grab.
export function handleAt(item: { center: Point; corners: readonly Point[] }, point: Point, reach: number): number {
  const first = item.corners[0];
  if (!first) {
    return -1;
  }

  const halfDiagonal = Math.hypot(first.x - item.center.x, first.y - item.center.y);
  let best = -1;
  let bestDistance = Math.min(reach, halfDiagonal / 2);

  item.corners.forEach((corner, index) => {
    const distance = Math.hypot(corner.x - point.x, corner.y - point.y);
    if (distance <= bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });

  return best;
}
