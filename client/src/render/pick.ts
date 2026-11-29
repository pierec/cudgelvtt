// Hit-testing against the render list, in world coordinates.

import { distanceToPath } from "../domain/curve";
import { labelContains, outlineContains } from "../domain/geometry";
import type { Outline } from "../domain/geometry";
import type { Point } from "../domain/wire";
import { outlinePoints } from "./layout";
import type { FrameItem, LineItem, RenderItem } from "./layout";

// How close, in CSS pixels, a press must be to a corner to grab its resize handle.
export const HANDLE_REACH = 8;

// How far, in CSS pixels, beyond a line's drawn width a click still hits it; generous, since most lines are hairlines.
export const LINE_REACH = 6;

// The topmost item under a world point. A line is hit within `lineReach` of its drawn width, unless the point lies in
// the drawn outline of an object one of its ends is attached to, which is hit instead ([UI-68]).
export function entryAt(renderList: readonly RenderItem[], point: Point, lineReach = 0): RenderItem | undefined {
  for (let index = renderList.length - 1; index >= 0; index -= 1) {
    const item = renderList[index];

    if (item && itemHit(item, point, lineReach)) {
      if (item.kind !== "line" || !anchoredUnder(renderList, item, point)) {
        return item;
      }
    }
  }

  return undefined;
}

// The frame whose box holds a world point that no drawn outline holds: the smallest by area, the topmost on a tie
// ([FRAME-11b]). `among` narrows the frames considered.
export function frameInteriorAt(renderList: readonly RenderItem[], point: Point, among: (id: string) => boolean = () => true): FrameItem | undefined {
  let best: { item: FrameItem; area: number } | undefined;

  for (const item of renderList) {
    if (item.kind !== "frame" || !among(item.id) || !outlineContains({ polygon: item.corners }, point)) {
      continue;
    }

    const area = polygonArea(item.corners);

    if (!best || area <= best.area) {
      best = { item, area };
    }
  }

  return best?.item;
}

function polygonArea(corners: readonly Point[]): number {
  let twice = 0;

  corners.forEach((corner, index) => {
    const next = corners[(index + 1) % corners.length] as Point;
    twice += corner.x * next.y - next.x * corner.y;
  });

  return Math.abs(twice) / 2;
}

function anchoredUnder(renderList: readonly RenderItem[], line: LineItem, point: Point): boolean {
  const nearest = nearestEnd(line.path, point);
  const anchor = nearest === "first" ? line.attached.first : nearest === "last" ? line.attached.last : undefined;

  return anchor !== undefined && renderList.some((item) => item.kind !== "line" && item.id === anchor && itemHit(item, point, 0));
}

// Which drawn end of a path, if either, holds the point of it nearest to `point`.
function nearestEnd(path: readonly Point[], point: Point): "first" | "last" | undefined {
  let best = Infinity;
  let end: "first" | "last" | undefined;

  for (let index = 1; index < path.length; index += 1) {
    const from = path[index - 1] as Point;
    const to = path[index] as Point;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = dx * dx + dy * dy;
    const along = length === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / length));
    const away = Math.hypot(from.x + along * dx - point.x, from.y + along * dy - point.y);

    if (away < best) {
      best = away;
      end = index === 1 && along === 0 ? "first" : index === path.length - 1 && along === 1 ? "last" : undefined;
    }
  }

  return end;
}

// A frame is hit on its drawn border, within reach as a line is, and on its drawn label, never in its interior
// ([FRAME-11]).
function itemHit(item: RenderItem, point: Point, lineReach: number): boolean {
  if (item.kind === "line") {
    return distanceToPath(item.path, point) <= item.width / 2 + lineReach;
  }

  if (item.kind === "frame") {
    const border = [...item.corners, item.corners[0] as Point];

    return distanceToPath(border, point) <= item.width / 2 + lineReach || (item.label !== undefined && labelContains(item.label, point));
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
