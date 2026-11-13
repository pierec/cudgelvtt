// Hit-testing against the render list, in world coordinates.

import { outlineContains } from "../domain/geometry";
import type { Outline } from "../domain/geometry";
import type { Point } from "../domain/wire";
import { outlinePoints } from "./layout";
import type { LineItem, RenderItem } from "./layout";

// How close, in CSS pixels, a press must be to a corner to grab its resize handle.
export const HANDLE_REACH = 8;

// How far, in CSS pixels, beyond a line's drawn width a click still hits it.
export const LINE_REACH = 4;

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
    return pathDistance(item.path, point) <= item.width / 2 + lineReach;
  }

  const outline: Outline =
    (item.kind === "room" || item.kind === "shape") && item.radii
      ? { center: item.center, rot: item.rot, radii: item.radii }
      : { polygon: outlinePoints(item) };

  return outlineContains(outline, point);
}

function pathDistance(path: LineItem["path"], point: Point): number {
  let nearest = Infinity;

  for (let index = 1; index < path.length; index += 1) {
    const a = path[index - 1] as Point;
    const b = path[index] as Point;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length));

    nearest = Math.min(nearest, Math.hypot(a.x + t * dx - point.x, a.y + t * dy - point.y));
  }

  return nearest;
}

// The corner of an item whose handle lies within `reach` of the point, nearest first; -1 for none.
// The reach never exceeds half the distance from a corner to the center, so a small object keeps a body to grab.
export function handleAt(item: Pick<RenderItem, "center" | "corners">, point: Point, reach: number): number {
  const first = item.corners[0];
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
