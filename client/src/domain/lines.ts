// Line ends, free or attached to objects, and the curves drawn between them through a line's bends ([LINE-*], [UI-17]).

import { fittedKnots, sampleSpline } from "./curve";
import { GRID_PERIOD, crossingsAlong, dropParent, gridPoint, lineEndPoints, outlineContains, outlineDistance, pathLength, pointAlong, subPath, worldAnchor, worldOutline } from "./geometry";
import type { Objects, Outline } from "./geometry";
import type { Style } from "./model";
import { drawOrder } from "./order";
import type { BoardObject, LineBend, LineDash, LineDecoration, LineEnd, LineObject, LineProps, LineWeight, NewObject, ObjectPatch, Point } from "./wire";

type Line = Pick<LineObject, "parent" | "x" | "y" | "props">;

// How near a line end must come to an object's drawn outline to attach to it: half a square ([LINE-5b]).
export const ATTACH_REACH = GRID_PERIOD / 2;

// The world points a line's ends resolve to, against its world anchor ([OBJ-2b], [lineEndPoints]).
export function lineEnds(line: Line, objects: Objects): Point[] {
  return lineEndPoints(line.props?.points ?? [], worldAnchor(line, objects), objects);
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

// A line's bends in the world, against its world anchor; they stay put when an object its ends attach to moves, and
// follow the line and the room it is a child of ([LINE-6]).
export function lineBends(line: Line, objects: Objects): Point[] {
  const anchor = worldAnchor(line, objects);

  return (line.props?.bends ?? []).map((bend) => ({ x: anchor.x + bend.dx, y: anchor.y + bend.dy }));
}

// A bend at a world point, against the line's world anchor; never snapped ([UI-8b]).
export function bendAt(anchor: Point, point: Point): LineBend {
  return { dx: point.x - anchor.x, dy: point.y - anchor.y };
}

// The props of a line with `bends`, leaving `bends` out when there are none ([OBJ-14c]).
export function withBends(props: LineProps, bends: readonly LineBend[]): LineProps {
  const { bends: _bends, ...rest } = props;

  return bends.length > 0 ? { ...rest, bends: [...bends] } : rest;
}

// The decorations `props` carry in the order a line lists them, without an empty `decorations` ([OBJ-14d], [OBJ-14e]).
export function withDecorations(props: LineProps, decorations: unknown): LineProps {
  const { decorations: _decorations, ...rest } = props;
  const ordered = orderedDecorations(decorations);

  return ordered.length > 0 ? { ...rest, decorations: ordered } : rest;
}

export interface LineShape {
  // The drawn curve, sampled.
  path: Point[];
  ends: Point[];
  bends: Point[];
  // Where a bend may be inserted: the middle of what is drawn of each span between two consecutive knots.
  middles: Point[];
}

// A line's drawn shape in the world: the smooth curve from its first end through its bends to its last, stopping
// where it first leaves the drawn outline of each object an end is attached to ([UI-17e]), a `point` POI's being
// its dot of world radius `dot` ([UI-31d]). Ends whose outlines leave nothing between them are not clipped.
export function lineShape(line: Line, objects: Objects, dot = 0): LineShape {
  const ends = lineEnds(line, objects);
  const bends = lineBends(line, objects);
  const knots = [ends[0]!, ...bends, ends[ends.length - 1]!];
  const { path, spanStarts } = sampleSpline(knots);
  const [first, last] = [line.props.points[0]!, line.props.points[line.props.points.length - 1]!];
  const startOutline = attachedOutline(first, objects, dot);
  const endOutline = attachedOutline(last, objects, dot);

  const total = pathLength(path);
  const from = startOutline ? (firstExit(path, startOutline, 1) ?? 0) : 0;
  const to = endOutline ? (firstExit(path, endOutline, -1) ?? total) : total;
  const clipped = from < to;

  const middles = spanStarts.map((start, index) => {
    const finish = spanStarts[index + 1] ?? total;
    const [shownFrom, shownTo] = clipped ? [Math.max(start, from), Math.min(finish, to)] : [start, finish];

    return pointAlong(path, shownFrom < shownTo ? (shownFrom + shownTo) / 2 : (start + finish) / 2);
  });

  return { path: clipped ? subPath(path, from, to) : path, ends, bends, middles };
}

export function linePath(line: Line, objects: Objects, dot = 0): Point[] {
  return lineShape(line, objects, dot).path;
}

// Every object but lines and frames, which nothing attaches to ([LINE-2]), topmost first: non-rooms in reverse draw
// order, then rooms.
function attachableTopmostFirst(objects: Objects): BoardObject[] {
  return drawOrder(objects)
    .filter((object) => object.kind !== "line" && object.kind !== "frame")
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
// against the line's world anchor `line` at `dropped`, where the end was carried to, snapped to `grid` ([LINE-5c]).
export function lineEndAt(line: Point, pointer: Point, dropped: Point, objects: Objects, reach: number, grid: number, dot = 0): LineEnd {
  const object = attachmentAt(objects, pointer, reach, dot);
  if (object) {
    return { object: object.id };
  }

  const at = gridPoint(dropped, grid);

  return { dx: at.x - line.x, dy: at.y - line.y };
}

// The patch parenting a line by where its ends now lie, keeping it where it is in the world ([LINE-7], [ROOM-3]);
// empty when its parent stays.
export function lineParentPatch(line: LineObject, objects: Objects): ObjectPatch {
  const anchor = worldAnchor(line, objects);
  const parent = dropParent(line, anchor, objects);
  const parentId = parent?.id ?? "";

  if (parentId === line.parent) {
    return {};
  }

  const origin = parent ? worldAnchor(parent, objects) : { x: 0, y: 0 };

  return { parent: parentId, x: anchor.x - origin.x, y: anchor.y - origin.y };
}

export function sameLineEnd(a: LineEnd | undefined, b: LineEnd | undefined): boolean {
  const left = a as Partial<{ object: string; dx: number; dy: number }> | undefined;
  const right = b as Partial<{ object: string; dx: number; dy: number }> | undefined;

  return left?.object === right?.object && left?.dx === right?.dx && left?.dy === right?.dy;
}

export const LINE_WEIGHTS: readonly LineWeight[] = ["hair", "fine", "bold"];

export const LINE_DASHES: readonly LineDash[] = ["solid", "dashed", "dotted"];

export const MAX_LINE_BENDS = 32;

export const LINE_DECORATIONS: readonly LineDecoration[] = ["double", "crossed"];

// The known decorations `listed` names, each once, in the order a line lists them ([OBJ-14e]).
export function orderedDecorations(listed: unknown): LineDecoration[] {
  const named = Array.isArray(listed) ? (listed as unknown[]) : [];

  return LINE_DECORATIONS.filter((decoration) => named.includes(decoration));
}

// `listed` with `decoration` turned on or off ([UI-79]).
export function decorationsWith(listed: unknown, decoration: LineDecoration, on: boolean): LineDecoration[] {
  const kept = orderedDecorations(listed).filter((other) => other !== decoration);

  return orderedDecorations(on ? [...kept, decoration] : kept);
}

// A new line's props before the tool's options apply, without decorations ([UI-59]).
export const LINE_PROPS = { weight: "fine", dash: "solid", color: "#4a4036", label: "" } as const satisfies Partial<LineProps>;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export type LineStroke = Pick<LineProps, "weight" | "dash" | "color">;

// The weight, dash and color a line tool set to `style` draws with, `defaults` standing in for what it does not know; a
// frame's border takes the same three with a frame's defaults.
export function lineStyle(style: Style, defaults: LineStroke = LINE_PROPS): LineStroke {
  const pick = <T>(known: readonly T[], value: unknown, fallback: T): T => (known.includes(value as T) ? (value as T) : fallback);

  return {
    weight: pick(LINE_WEIGHTS, style.weight, defaults.weight),
    dash: pick(LINE_DASHES, style.dash, defaults.dash),
    color: typeof style.color === "string" && HEX_COLOR.test(style.color) ? style.color : defaults.color,
  };
}

// The line drawn by dragging along `stroke` ([UI-16]), anchored at its snapped start: each end attached or Free as a
// dragged end would be, bending through as few of the stroke's points as keep the curve within `tolerance` of it
// ([UI-16c], [UI-16d]), the bends never snapped ([UI-8b]). What the stroke drew inside an outline an end attaches to
// neither bends nor counts. Null when both ends come to the same ([UI-16e]).
export function newLine(
  id: string,
  stroke: readonly Point[],
  objects: Objects,
  reach: number,
  grid: number,
  tolerance: number,
  style: Style = {},
  dot = 0,
): Extract<NewObject, { kind: "line" }> | null {
  const from = stroke[0];
  const to = stroke[stroke.length - 1];
  if (!from || !to || stroke.length < 2) {
    return null;
  }

  const anchor = gridPoint(from, grid);
  const line = { id, kind: "line" as const, parent: "", x: anchor.x, y: anchor.y, w: 0, h: 0, rot: 0 };
  const ends = [lineEndAt(line, from, from, objects, reach, grid, dot), lineEndAt(line, to, to, objects, reach, grid, dot)];
  if (sameLineEnd(ends[0], ends[1])) {
    return null;
  }

  const outlines = ends.map((end) => attachedOutline(end, objects, dot)).filter((outline): outline is Outline => outline !== undefined);
  const inside = (point: Point): boolean => outlines.some((outline) => outlineContains(outline, point));
  const bends = fittedKnots(stroke, tolerance, MAX_LINE_BENDS, inside).map((knot) => bendAt(anchor, knot));

  return { ...line, props: withDecorations(withBends({ ...LINE_PROPS, ...lineStyle(style), points: ends }, bends), style.decorations) };
}
