// Line ends, free or attached to objects, and the paths drawn between them ([LINE-*], [UI-17]).

import { crossingsAlong, gridPoint, objectCenter, outlineContains, outlineDistance, pathLength, pointAlong, subPath, worldOutline } from "./geometry";
import type { Objects, Outline } from "./geometry";
import type { Style } from "./model";
import { drawOrder } from "./order";
import type { BoardObject, LineEnd, LineObject, LineRoute, NewObject, Point } from "./wire";

type Line = Pick<LineObject, "x" | "y" | "props">;

// The world points a line's ends resolve to: a Free end against the line's anchor, an Attached end at its object's
// center wherever that object is now ([LINE-3b], [UI-17]). An end whose object is gone stays at the anchor until
// the delete's effects free it ([LINE-4b]).
export function lineEnds(line: Line, objects: Objects): Point[] {
  return (line.props?.points ?? []).map((end) => {
    if (!("object" in end)) {
      return { x: line.x + end.dx, y: line.y + end.dy };
    }

    const object = objects.get(end.object);

    return object ? objectCenter(object, objects) : { x: line.x, y: line.y };
  });
}

// The path between two resolved ends: one segment for a `straight` line ([UI-17d]); for an `elbow`, runs leaving
// each end along the axis on which the ends lie farther apart, horizontally on a tie ([UI-17b]), joined halfway as
// a Z, or one segment between level ends ([UI-17c]).
function routeBetween(route: LineRoute | undefined, from: Point, to: Point): Point[] {
  if (route !== "elbow" || from.x === to.x || from.y === to.y) {
    return [from, to];
  }

  if (Math.abs(to.x - from.x) >= Math.abs(to.y - from.y)) {
    const middle = (from.x + to.x) / 2;
    return [from, { x: middle, y: from.y }, { x: middle, y: to.y }, to];
  }

  const middle = (from.y + to.y) / 2;

  return [from, { x: from.x, y: middle }, { x: to.x, y: middle }, to];
}

// How far along a path, walking forward (`direction` 1) or back from its far end (-1), it first goes from inside a
// drawn outline to outside it; undefined if it never does.
function firstExit(path: readonly Point[], outline: Outline, direction: 1 | -1): number | undefined {
  const step = 1e-6 * Math.max(1, pathLength(path));
  const crossings = crossingsAlong(path, outline);
  const walked = direction > 0 ? crossings : crossings.reverse();
  const inside = (distance: number): boolean => outlineContains(outline, pointAlong(path, distance));

  return walked.find((distance) => inside(distance - direction * step) && !inside(distance + direction * step));
}

function attachedOutline(end: LineEnd, objects: Objects, dot: number): Outline | undefined {
  const object = "object" in end ? objects.get(end.object) : undefined;

  return object && worldOutline(object, objects, dot);
}

// A line's drawn path in the world: its route between its resolved ends, stopping where it first leaves the drawn
// outline of each object an end is attached to ([UI-17e]), a `point` POI's being its dot of world radius `dot`
// ([UI-31d]). Ends whose outlines leave nothing between them are not clipped.
export function linePath(line: Line, objects: Objects, dot = 0): Point[] {
  const ends = lineEnds(line, objects);
  const path = routeBetween(line.props?.route, ends[0]!, ends[ends.length - 1]!);
  const [first, last] = [line.props.points[0]!, line.props.points[line.props.points.length - 1]!];
  const startOutline = attachedOutline(first, objects, dot);
  const endOutline = attachedOutline(last, objects, dot);

  const total = pathLength(path);
  const from = startOutline ? (firstExit(path, startOutline, 1) ?? 0) : 0;
  const to = endOutline ? (firstExit(path, endOutline, -1) ?? total) : total;

  return from < to ? subPath(path, from, to) : path;
}

// Every object but lines, topmost first: roots by `z`, each room's children drawn right above it.
function attachableTopmostFirst(objects: Objects): BoardObject[] {
  return drawOrder(objects)
    .filter((object) => object.kind !== "line")
    .reverse();
}

// The object a line end released at a world point attaches to ([LINE-5]): the topmost one other than a line whose
// drawn outline contains the point, else the one whose drawn outline is nearest within `reach`, the topmost on a
// tie ([LINE-5b]); null for none. A `point` POI's drawn outline is its dot of world radius `dot` ([UI-31d]).
export function attachmentAt(objects: Objects, point: Point, reach: number, dot = 0): BoardObject | null {
  const candidates = attachableTopmostFirst(objects).map((object) => ({ object, outline: worldOutline(object, objects, dot) }));
  const under = candidates.find((candidate) => outlineContains(candidate.outline, point));

  if (under) {
    return under.object;
  }

  let best: { object: BoardObject; distance: number } | null = null;

  for (const candidate of candidates) {
    const distance = outlineDistance(candidate.outline, point);

    if (distance <= reach && (best === null || distance < best.distance)) {
      best = { object: candidate.object, distance };
    }
  }

  return best?.object ?? null;
}

// The end a line end released with the unsnapped pointer at `pointer` takes: Attached per [attachmentAt], or Free
// against the line's anchor at `dropped`, where the end was carried to, snapped to `grid` ([LINE-5c]).
export function lineEndAt(line: Point, pointer: Point, dropped: Point, objects: Objects, reach: number, grid: number, dot = 0): LineEnd {
  const object = attachmentAt(objects, pointer, reach, dot);
  if (object) {
    return { object: object.id };
  }

  const at = gridPoint(dropped, grid);

  return { dx: at.x - line.x, dy: at.y - line.y };
}

export function sameLineEnd(a: LineEnd | undefined, b: LineEnd | undefined): boolean {
  const left = a as Partial<{ object: string; dx: number; dy: number }> | undefined;
  const right = b as Partial<{ object: string; dx: number; dy: number }> | undefined;

  return left?.object === right?.object && left?.dx === right?.dx && left?.dy === right?.dy;
}

export const LINE_PROPS = { width: 4, route: "elbow", color: "#6b5b45", label: "" } as const;

const LINE_ROUTES: readonly unknown[] = ["straight", "elbow"] satisfies LineRoute[];

function routeOf(style: Style): { route: LineRoute } | Record<string, never> {
  return LINE_ROUTES.includes(style.route) ? { route: style.route as LineRoute } : {};
}

// The `elbow` line drawn by dragging from one world point to another ([UI-16]), anchored at the first, snapped;
// null when both ends come to the same.
export function newLine(id: string, from: Point, to: Point, objects: Objects, reach: number, grid: number, style: Style = {}, dot = 0): Extract<NewObject, { kind: "line" }> | null {
  const anchor = gridPoint(from, grid);
  const line = { id, kind: "line" as const, parent: "", x: anchor.x, y: anchor.y, w: 0, h: 0, rot: 0 };
  const ends = [lineEndAt(line, from, from, objects, reach, grid, dot), lineEndAt(line, to, to, objects, reach, grid, dot)];

  return sameLineEnd(ends[0], ends[1]) ? null : { ...line, props: { ...LINE_PROPS, ...routeOf(style), points: ends } };
}
