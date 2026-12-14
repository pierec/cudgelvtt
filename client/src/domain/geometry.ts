// World geometry of objects: anchors, outlines, grid snapping, resizing, dropping into rooms, and paths.

import { hexGuideOf, hexVertices, snappedHexCenter } from "./hex";
import type { HexGuide } from "./hex";
import { byZThenId } from "./order";
import type { BoardObject, ContainerObject, FrameObject, HexObject, LabelOffset, LineEnd, NewObject, ObjectPatch, OutlineProps, Point, Props, RoomObject, Shape, UpdateOpDraft, Vertex } from "./wire";
import { isFilledContainer, updateOf } from "./wire";

export type Objects = ReadonlyMap<string, BoardObject>;

export interface Size {
  w: number;
  h: number;
}

export interface Box extends Point, Size {}

// Top-left, top-right, bottom-right, bottom-left, in render-list order.
export type Corner = 0 | 1 | 2 | 3;

export interface PolygonOutline {
  polygon: Point[];
  center?: Point;
  rot?: number;
}

export interface EllipseOutline {
  center: Point;
  rot: number;
  radii: Point;
}

export type Outline = PolygonOutline | EllipseOutline;

export interface Placed {
  parent: string;
  x: number;
  y: number;
}

export interface Placement {
  parent?: string;
  x: number;
  y: number;
}

const EPSILON = 1e-9;
const CHILD_KINDS = ["note", "image", "poi", "line"];
const WALL_REACH = 0.4;
const ELLIPSE_SAMPLES = 64;

// The side of one grid square in world units, the same in every chamber; everything is measured in squares.
export const GRID_PERIOD = 10;

export type GridGuide = { kind: "square"; period: number } | HexGuide;
export const SQUARE_GUIDE = { kind: "square", period: GRID_PERIOD } as const;

export const MIN_POLYGON_POINTS = 3;
export const MAX_POLYGON_POINTS = 64;

const CORNER_SIGNS: readonly [Point, Point, Point, Point] = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }];

interface Turn {
  cos: number;
  sin: number;
}

const QUARTER_TURNS: readonly Turn[] = [{ cos: 1, sin: 0 }, { cos: 0, sin: 1 }, { cos: -1, sin: 0 }, { cos: 0, sin: -1 }];

// The period an object of `kind` snaps to on a grid of `grid`: half of it for a POI ([UI-8c]) or an image ([UI-8d]),
// the grid itself for anything else ([UI-8b]); 0 without a grid.
export function snapPeriod(kind: string, grid: number): number {
  return kind === "poi" || kind === "image" ? grid / 2 : grid;
}

// The grid intersection nearest a world point ([UI-8b]); the point itself without a grid (`period` 0).
// On a whole-numbered period the result is an exact multiple of it.
export function gridPoint(point: Point, period: number): Point {
  if (!(period > 0)) {
    return point;
  }

  return { x: Math.round(point.x / period) * period, y: Math.round(point.y / period) * period };
}

// Where an object whose top-left corner is at `corner` lands on a grid of `grid` ([UI-8b] to [UI-8e]): a `rect` or `ellipse` POI or
// an image snaps its center to the half-grid along each axis on which it is smaller than one grid period, and any
// other object, or axis, snaps its top-left corner to its kind's period. Without a grid the corner stays.
// Whether a line has no Free end, so that moving it shifts only its anchor and bends ([UI-37g]).
export function isFullyAttached(object: { kind: string; props: Props }): boolean {
  return object.kind === "line" && "points" in object.props && (object.props.points ?? []).every((end) => "object" in end);
}

// A line without a Free end moves with the pointer, unsnapped ([UI-37g]).
export function snappedCorner(object: BoardObject | NewObject, corner: Point, grid: number): Point {
  if (object.kind === "hex" && grid > 0) {
    const center = { x: corner.x + object.w / 2, y: corner.y + object.h / 2 };
    const snapped = snappedHexCenter(center, hexGuideOf(object));

    return { x: snapped.x === center.x ? corner.x : snapped.x - object.w / 2, y: snapped.y === center.y ? corner.y : snapped.y - object.h / 2 };
  }

  const period = isFullyAttached(object) ? 0 : snapPeriod(object.kind, grid);
  const centers = object.kind === "image" || (object.kind === "poi" && !("shape" in object.props && object.props.shape === "poly"));
  const snapAxis = (at: number, size: number): number => {
    if (!(period > 0)) {
      return at;
    }

    return centers && size < grid ? Math.round((at + size / 2) / period) * period - size / 2 : Math.round(at / period) * period;
  };

  return { x: snapAxis(corner.x, object.w), y: snapAxis(corner.y, object.h) };
}

// Cosine and sine of an object's rotation, exact on quarter turns so an upright drag stays on one axis.
function turnOf(rot: number | undefined): Turn {
  const quarters = (rot || 0) / 90;

  if (Number.isInteger(quarters)) {
    return QUARTER_TURNS[((quarters % 4) + 4) % 4]!;
  }

  const turn = ((rot as number) * Math.PI) / 180;

  return { cos: Math.cos(turn), sin: Math.sin(turn) };
}

// The geometry of an object after one corner is dragged by `drag` while the opposite corner stays where it is.
// Works in the object's own rotated frame, so a rotated object keeps its angle and resizes along its edges.
// Every value is the object's own plus what the drag adds, so a drag of nothing along an axis leaves the values
// on that axis exactly as they were ([SYNC-8b]).
// A side stops at `smallest.w` or `smallest.h`; the spec asks only for a positive size ([OPS-10n]).
export function resizePatch(object: Box & { rot?: number }, corner: Corner, drag: Point, smallest: Size): Box {
  const { cos, sin } = turnOf(object.rot);
  const sign = CORNER_SIGNS[corner];

  const grownW = Math.max(smallest.w - object.w, sign.x * (drag.x * cos + drag.y * sin));
  const grownH = Math.max(smallest.h - object.h, sign.y * (-drag.x * sin + drag.y * cos));

  const along = { x: (sign.x * grownW) / 2, y: (sign.y * grownH) / 2 };
  const centerShift = { x: along.x * cos - along.y * sin, y: along.x * sin + along.y * cos };

  return {
    x: object.x + (centerShift.x - grownW / 2),
    y: object.y + (centerShift.y - grownH / 2),
    w: object.w + grownW,
    h: object.h + grownH,
  };
}

// The geometry of an image after one corner is dragged by `drag` with the opposite corner fixed, keeping the file's
// `natural` proportions ([UI-38]). Of the two proportional sizes whose width or height reaches the pointer, the
// larger is taken; a distorted image regains its proportions ([UI-38b]). A single scale floor keeps each side at
// least `smallest`. With a grid `period`, only the moving edge of the longer natural side (the width of a square)
// snaps, and the other side follows the ratio ([UI-38c]); `origin` is the world anchor of the object's parent.
export function aspectResizePatch(object: Box & { rot?: number }, corner: Corner, drag: Point, natural: Size, smallest: Size, period: number, origin: Point): Box {
  const grown = growth(object, corner, drag);
  const floor = Math.max(smallest.w / natural.w, smallest.h / natural.h);
  const reach = Math.max((object.w + grown.w) / natural.w, (object.h + grown.h) / natural.h);
  const scale = Math.max(floor, reach);

  if (!(period > 0)) {
    return scaledPatch(object, corner, natural, scale);
  }

  if (Number.isInteger((object.rot || 0) / 90)) {
    return gridLineAspectResize(object, corner, natural, scale, floor, period, origin);
  }

  const side = Math.max(natural.w, natural.h);

  return scaledPatch(object, corner, natural, gridEdge(side * scale, side * floor, 1, period) / side);
}

// The box drawn from `press` toward `pointer` in the proportions of `natural`: one corner at the press, sized by the
// corner rule of an aspect resize ([HEX-11]).
export function aspectBox(press: Point, pointer: Point, natural: Size): Box {
  const drag = { x: pointer.x - press.x, y: pointer.y - press.y };
  const [left, right]: [Corner, Corner] = drag.y < 0 ? [0, 1] : [3, 2];
  const corner = drag.x < 0 ? left : right;

  return aspectResizePatch({ x: press.x, y: press.y, w: 0, h: 0 }, corner, drag, natural, { w: 0, h: 0 }, 0, { x: 0, y: 0 });
}

function scaledPatch(object: Box & { rot?: number }, corner: Corner, natural: Size, scale: number): Box {
  const sized = { w: natural.w * scale, h: natural.h * scale };
  const patch = resizePatch(object, corner, dragFor(object, corner, { w: sized.w - object.w, h: sized.h - object.h }), { w: 0, h: 0 });

  return { ...patch, w: sized.w, h: sized.h };
}

// Aspect resize on a quarter turn, upright included, where the moving edge of the longer side stays parallel to a
// world axis: that edge goes exactly onto a world grid line and is stored as such; the other side follows the ratio.
function gridLineAspectResize(object: Box & { rot?: number }, corner: Corner, natural: Size, scale: number, floor: number, period: number, origin: Point): Box {
  const { cos, sin } = turnOf(object.rot);
  const sign = CORNER_SIGNS[corner];
  const turned = (point: Point): Point => ({ x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos });
  const horizontal = natural.w >= natural.h;
  const side = horizontal ? natural.w : natural.h;

  if (cos === 1 && sin === 0) {
    return uprightAspectResize(object, corner, natural, scale, floor, period, origin);
  }

  const center = { x: origin.x + object.x + object.w / 2, y: origin.y + object.y + object.h / 2 };
  const half = turned({ x: (sign.x * object.w) / 2, y: (sign.y * object.h) / 2 });
  const fixed = { x: center.x - half.x, y: center.y - half.y };

  const longer = turned(horizontal ? { x: sign.x, y: 0 } : { x: 0, y: sign.y });
  const axis = longer.x !== 0 ? "x" : "y";
  const direction = longer[axis];
  const edge = gridEdge(fixed[axis] + direction * side * scale, fixed[axis] + direction * side * floor, direction, period);
  const length = direction * (edge - fixed[axis]);

  const sized = horizontal
    ? { w: length, h: (length * natural.h) / natural.w }
    : { w: (length * natural.w) / natural.h, h: length };
  const delta = turned({ x: sign.x * sized.w, y: sign.y * sized.h });
  const nearest = { x: fixed.x + Math.min(0, delta.x), y: fixed.y + Math.min(0, delta.y) };
  nearest[axis] = Math.min(fixed[axis], edge);

  return {
    x: nearest.x - origin.x + (Math.abs(delta.x) - sized.w) / 2,
    y: nearest.y - origin.y + (Math.abs(delta.y) - sized.h) / 2,
    w: sized.w,
    h: sized.h,
  };
}

// The upright case of [gridLineAspectResize]: the fixed sides keep the object's own values and the snapped edge is
// assigned from its grid line, as in [uprightGridResize], so nothing drifts by a rounding error.
function uprightAspectResize(object: Box, corner: Corner, natural: Size, scale: number, floor: number, period: number, origin: Point): Box {
  const sign = CORNER_SIGNS[corner];
  const horizontal = natural.w >= natural.h;
  const side = horizontal ? natural.w : natural.h;
  const [along, across] = horizontal ? (["x", "y"] as const) : (["y", "x"] as const);
  const [alongSize, acrossSize] = horizontal ? (["w", "h"] as const) : (["h", "w"] as const);
  const start = origin[along] + object[along];
  const end = start + object[alongSize];
  let position = object[along];
  let length: number;

  if (sign[along] > 0) {
    const edge = gridEdge(start + side * scale, start + side * floor, 1, period);
    length = edge - origin[along] - object[along];
  } else {
    const edge = gridEdge(end - side * scale, end - side * floor, -1, period);
    position = edge - origin[along];
    length = object[along] + object[alongSize] - position;
  }

  const other = (length * (horizontal ? natural.h : natural.w)) / side;
  const otherPosition = sign[across] > 0 ? object[across] : object[across] + object[acrossSize] - other;
  const patch = { x: 0, y: 0, w: 0, h: 0 };
  patch[along] = position;
  patch[across] = otherPosition;
  patch[alongSize] = length;
  patch[acrossSize] = other;

  return patch;
}

// The grid line nearest `edge` along one world axis, short of `limit`: not below it when the edge is on the side
// that grows with the pointer (`sign` 1), not above it otherwise.
function gridEdge(edge: number, limit: number, sign: number, period: number): number {
  const nearest = Math.round(edge / period) * period;

  if (sign > 0) {
    return nearest >= limit ? nearest : Math.ceil(limit / period) * period;
  }

  return nearest <= limit ? nearest : Math.floor(limit / period) * period;
}

// How much each side of an object grows when its `corner` is dragged by `drag`, in its own rotated frame.
function growth(object: { rot?: number }, corner: Corner, drag: Point): Size {
  const { cos, sin } = turnOf(object.rot);
  const sign = CORNER_SIGNS[corner];

  return { w: sign.x * (drag.x * cos + drag.y * sin), h: sign.y * (-drag.x * sin + drag.y * cos) };
}

// The world displacement that grows the sides of an object by `grown`, the inverse of [growth].
function dragFor(object: { rot?: number }, corner: Corner, grown: Size): Point {
  const { cos, sin } = turnOf(object.rot);
  const sign = CORNER_SIGNS[corner];
  const along = { x: sign.x * grown.w, y: sign.y * grown.h };

  return { x: along.x * cos - along.y * sin, y: along.x * sin + along.y * cos };
}

// The grid intersection nearest `to` where the dragged `corner`, at `at`, leaves each side at least `smallest`;
// null if there is none. Those places form a quadrant of the object's own rotated frame, and the nearest point of
// it is `to` with each side's growth held to its minimum. An intersection lies within two periods of that point,
// so only grid rows that close to `to` can hold the answer; on each row the quadrant is one interval of x.
function nearestFittingIntersection(object: Box & { rot?: number }, corner: Corner, at: Point, to: Point, smallest: Size, period: number): Point | null {
  const { cos, sin } = turnOf(object.rot);
  const sign = CORNER_SIGNS[corner];
  const least = { w: smallest.w - object.w, h: smallest.h - object.h };
  const reached = growth(object, corner, { x: to.x - at.x, y: to.y - at.y });
  const held = dragFor(object, corner, { w: Math.max(reached.w, least.w), h: Math.max(reached.h, least.h) });
  const reach = Math.hypot(at.x + held.x - to.x, at.y + held.y - to.y) + 2 * period;

  // Each side's growth is `along.x * (x - at.x) + along.y * (y - at.y)`, and must be at least `least`.
  const sides = [
    { along: { x: sign.x * cos, y: sign.x * sin }, least: least.w },
    { along: { x: -sign.y * sin, y: sign.y * cos }, least: least.h },
  ];

  let best: Point | null = null;
  let bestDistance = reach;

  for (let row = Math.ceil((to.y - reach) / period); row <= Math.floor((to.y + reach) / period); row++) {
    const y = row * period;
    if (Math.abs(y - to.y) > bestDistance) {
      continue;
    }

    let low = -Infinity;
    let high = Infinity;

    for (const side of sides) {
      const rest = side.least - side.along.y * (y - at.y);

      if (side.along.x > 0) {
        low = Math.max(low, at.x + rest / side.along.x);
      } else if (side.along.x < 0) {
        high = Math.min(high, at.x + rest / side.along.x);
      } else if (rest > 0) {
        low = Infinity;
      }
    }

    let column = Math.round(Math.min(Math.max(to.x, low), high) / period);
    if (column * period < low) {
      column += 1;
    } else if (column * period > high) {
      column -= 1;
    }

    const x = column * period;
    const distance = Math.hypot(x - to.x, y - to.y);

    if (x >= low && x <= high && distance < bestDistance) {
      best = { x, y };
      bestDistance = distance;
    }
  }

  return best;
}

// The geometry of an object after its `corner`, at `at` in the world, is dragged towards `to` and snapped to the
// grid ([UI-8b]); the opposite corner stays where it is. The corner goes to the intersection nearest `to` among
// those that leave each side at least `smallest`, so a grid coarser than the object never collapses it.
// `origin` is the world anchor of the object's parent.
// Upright, the snapped values are assigned rather than added, so a moved edge lies exactly on its grid line
// and the stored coordinate of a child of an on-grid room is an exact multiple too; an edge already on the line
// it snaps to keeps its values, so a drag that snaps back changes nothing ([SYNC-8b]).
// Rotated, quarter turns included, the stored values are not corners, so the corner lands on the intersection up
// to rounding.
export function gridResizePatch(object: Box & { rot?: number }, corner: Corner, at: Point, to: Point, smallest: Size, period: number, origin: Point): Box {
  const { cos, sin } = turnOf(object.rot);

  if (cos === 1 && sin === 0) {
    return uprightGridResize(object, corner, to, smallest, period, origin);
  }

  const target = nearestFittingIntersection(object, corner, at, to, smallest, period) ?? to;

  return resizePatch(object, corner, { x: target.x - at.x, y: target.y - at.y }, smallest);
}

function uprightGridResize(object: Box, corner: Corner, to: Point, smallest: Size, period: number, origin: Point): Box {
  const sign = CORNER_SIGNS[corner];
  const left = origin.x + object.x;
  const top = origin.y + object.y;
  const patch = { x: object.x, y: object.y, w: object.w, h: object.h };

  if (sign.x > 0) {
    const edge = gridEdge(to.x, left + smallest.w, 1, period);
    patch.w = edge === left + object.w ? object.w : edge - origin.x - object.x;
  } else {
    const edge = gridEdge(to.x, left + object.w - smallest.w, -1, period);
    patch.x = edge === left ? object.x : edge - origin.x;
    patch.w = edge === left ? object.w : object.w + (object.x - patch.x);
  }

  if (sign.y > 0) {
    const edge = gridEdge(to.y, top + smallest.h, 1, period);
    patch.h = edge === top + object.h ? object.h : edge - origin.y - object.y;
  } else {
    const edge = gridEdge(to.y, top + object.h - smallest.h, -1, period);
    patch.y = edge === top ? object.y : edge - origin.y;
    patch.h = edge === top ? object.h : object.h + (object.y - patch.y);
  }

  return patch;
}

// A child's anchor is against its parent's, and an object in a framed room sits two levels deep, adding the room's
// and the frame's ([OBJ-2b]); the hierarchy goes no deeper ([ROOM-1]).
export function worldAnchor(object: Placement, objects: Objects): Point {
  const anchor = { x: object.x, y: object.y };
  let parent = object.parent ? objects.get(object.parent) : undefined;

  for (let depth = 0; parent && depth < 2; depth += 1) {
    anchor.x += parent.x;
    anchor.y += parent.y;
    parent = parent.parent ? objects.get(parent.parent) : undefined;
  }

  return anchor;
}

// Where an object's box is centered in the world; a line end Attached to it resolves there ([UI-17]).
export function objectCenter(object: Placement & Size, objects: Objects): Point {
  const anchor = worldAnchor(object, objects);

  return { x: anchor.x + object.w / 2, y: anchor.y + object.h / 2 };
}

export function rotatedAround(center: Point, point: Point, degrees: number | undefined): Point {
  if (!degrees) {
    return point;
  }

  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - center.x;
  const dy = point.y - center.y;

  return { x: center.x + dx * cos - dy * sin, y: center.y + dx * sin + dy * cos };
}

// The outline of a `shape` within a w x h box, clockwise from the first vertex ([ROOM-10b]); a `poly` takes its
// `points` as fractions of the box ([ROOM-10f]). Null for an ellipse or a point, which no vertices outline.
export function outlinePolygon(shape: Shape | undefined, w: number, h: number, points: readonly Vertex[] = []): Point[] | null {
  switch (shape) {
    case "poly":
      return points.map((point) => ({ x: point.x * w, y: point.y * h }));

    case "ellipse":
    case "point":
      return null;

    default:
      return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  }
}

const ELLIPSE_PRESET_VERTICES = 16;

// A preset's outline as fractions of its box ([UI-2d]): a rect's corners, or an ellipse traced clockwise from the top.
export function presetPoints(shape: "rect" | "ellipse"): Vertex[] {
  if (shape === "rect") {
    return [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  }

  return Array.from({ length: ELLIPSE_PRESET_VERTICES }, (_, k) => {
    const angle = (k * 2 * Math.PI) / ELLIPSE_PRESET_VERTICES;

    return { x: 0.5 + 0.5 * Math.sin(angle), y: 0.5 - 0.5 * Math.cos(angle) };
  });
}

function onSegment(point: Point, a: Point, b: Point): boolean {
  const cross = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
  const scale = Math.hypot(b.x - a.x, b.y - a.y) || 1;

  return (
    Math.abs(cross) <= EPSILON * scale &&
    point.x >= Math.min(a.x, b.x) - EPSILON &&
    point.x <= Math.max(a.x, b.x) + EPSILON &&
    point.y >= Math.min(a.y, b.y) - EPSILON &&
    point.y <= Math.max(a.y, b.y) + EPSILON
  );
}

function insidePolygon(point: Point, polygon: readonly Point[]): boolean {
  let inside = false;

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;

    if (onSegment(point, a, b)) {
      return true;
    }

    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }

  return inside;
}

// Whether a world point lies within a container's outline, its boundary included ([ROOM-2]).
function containerContains(container: BoardObject | NewObject, point: Point, objects: Objects): boolean {
  return outlineContains(worldOutline(container, objects), point);
}

// The world points a line anchored at `anchor` in the world has its ends at: a Free end against that anchor, an
// Attached end at its object's center wherever that object is now ([LINE-3b], [UI-17]). An end whose object is gone
// stays at the anchor until the delete's effects free it ([LINE-4b]).
export function lineEndPoints(points: readonly LineEnd[], anchor: Point, objects: Objects): Point[] {
  return points.map((end) => {
    if (!("object" in end)) {
      return { x: anchor.x + end.dx, y: anchor.y + end.dy };
    }

    const object = objects.get(end.object);

    return object ? objectCenter(object, objects) : anchor;
  });
}

// The points that must lie within a room for an object anchored at `anchor` to be inside it: a line's ends, its bends
// playing no part ([ROOM-2b]), or any other object's center ([ROOM-2]).
function containedPoints(object: BoardObject | NewObject, anchor: Point, objects: Objects): Point[] {
  if (object.kind === "line") {
    return lineEndPoints(object.props.points ?? [], anchor, objects);
  }

  return [{ x: anchor.x + object.w / 2, y: anchor.y + object.h / 2 }];
}

// Rooms and hexes can only drop into frames; ordinary objects prefer the smallest containing room or hex
// before checking frames. The topmost wins a tie ([FRAME-3], [ROOM-3b], [ROOM-3c]).
export function dropParent(object: BoardObject | NewObject, anchor: Point, objects: Objects): ContainerObject | null {
  const points = containedPoints(object, anchor, objects);

  if (isFilledContainer(object.kind)) {
    return smallestContaining("frame", object.id, points, objects);
  }

  if (!CHILD_KINDS.includes(object.kind)) {
    return null;
  }

  return smallestContaining("filled", object.id, points, objects) ?? smallestContaining("frame", object.id, points, objects);
}

// The smallest frame whose box holds `point`, the topmost by `z` on a tie; null outside every frame.
export function frameAt(point: Point, objects: Objects): FrameObject | null {
  const frame = smallestContaining("frame", "", [point], objects);

  return frame?.kind === "frame" ? frame : null;
}

// The topmost hex whose drawn outline holds `point` ([HEX-1]); null when it lies within none.
export function hexAt(point: Point, objects: Objects): HexObject | null {
  let best: HexObject | null = null;

  for (const object of objects.values()) {
    if (object.kind === "hex" && (best === null || byZThenId(object, best) > 0) && outlineContains(worldOutline(object, objects), point)) {
      best = object;
    }
  }

  return best;
}

function smallestContaining(layer: "filled" | "frame", self: string, points: readonly Point[], objects: Objects): ContainerObject | null {
  let best: ContainerObject | null = null;

  for (const container of objects.values()) {
    if (container.kind !== "room" && container.kind !== "hex" && container.kind !== "frame") {
      continue;
    }

    if ((layer === "frame") !== (container.kind === "frame") || container.id === self || !points.every((point) => containerContains(container, point, objects))) {
      continue;
    }

    const smaller = best === null || container.w * container.h < best.w * best.h;
    const tied = best !== null && container.w * container.h === best.w * best.h && byZThenId(container, best) > 0;

    if (smaller || tied) {
      best = container;
    }
  }

  return best;
}

// The world-parented rooms and objects a frame drawn as `frame` takes in when it is created: each inside it, a room by
// its center and a line by its two ends ([FRAME-2], [FRAME-4]). An object that already has a parent stays where it is
// ([FRAME-4b]).
export function adoptedBy(frame: NewObject, objects: Objects): BoardObject[] {
  return [...objects.values()].filter(
    (object) =>
      object.parent === "" &&
      object.kind !== "frame" &&
      object.id !== frame.id &&
      containedPoints(object, worldAnchor(object, objects), objects).every((point) => containerContains(frame, point, objects)),
  );
}

// The `{parent, x, y}` updates that keep a room's or a frame's direct children where they are in the world once `patch`
// moves its anchor, each offset against the anchor's move and naming the container, so it lands where it was shown even
// if someone else reparents the child first ([ROOM-4]); none when the anchor stays or for any other kind ([ROOM-7b]).
export function anchorKeepingPatches(container: BoardObject, patch: ObjectPatch, objects: Objects): Map<string, ObjectPatch> {
  const patches = new Map<string, ObjectPatch>();
  if (!isFilledContainer(container.kind) && container.kind !== "frame") {
    return patches;
  }

  const before = worldAnchor(container, objects);
  const after = worldAnchor({ parent: patch.parent ?? container.parent, x: patch.x ?? container.x, y: patch.y ?? container.y }, objects);
  const moved = { x: after.x - before.x, y: after.y - before.y };

  if (moved.x === 0 && moved.y === 0) {
    return patches;
  }

  for (const child of objects.values()) {
    if (child.parent === container.id) {
      patches.set(child.id, { parent: container.id, x: child.x - moved.x, y: child.y - moved.y });
    }
  }

  return patches;
}

// The updates of [anchorKeepingPatches], to follow the container's own in one batch ([ROOM-7b]).
export function anchorKeepingUpdates(container: BoardObject, patch: ObjectPatch, objects: Objects): UpdateOpDraft[] {
  return [...anchorKeepingPatches(container, patch, objects)].flatMap(([id, childPatch]) => {
    const child = objects.get(id);

    return child ? [updateOf(child, childPatch)] : [];
  });
}

// The coordinates of an object, under the parent it has, once its anchor is at `anchor` in the world:
// its own, shifted by as much as the anchor is.
// With a grid the anchor goes to the nearest intersection ([UI-8b]), and the coordinates are that intersection
// against the parent's anchor, so they are exact multiples of the period while the parent is on the grid. An
// anchor that snaps back to where it was keeps the object's own values ([SYNC-8b]).
export function positionAt(object: Placement, anchor: Point, objects: Objects, grid = 0): Point {
  return grid > 0 ? positionOnGrid(object, gridPoint(anchor, grid), objects) : positionBy(object, anchor, objects);
}

function positionBy(object: Placement, anchor: Point, objects: Objects): Point {
  const from = worldAnchor(object, objects);

  return { x: object.x + (anchor.x - from.x), y: object.y + (anchor.y - from.y) };
}

// The coordinates of an object once its anchor is at `snapped`, an intersection already chosen.
function positionOnGrid(object: Placement, snapped: Point, objects: Objects): Point {
  const from = worldAnchor(object, objects);
  const origin = worldAnchor({ parent: object.parent, x: 0, y: 0 }, objects);

  return {
    x: snapped.x === from.x ? object.x : snapped.x - origin.x,
    y: snapped.y === from.y ? object.y : snapped.y - origin.y,
  };
}

// The patch placing an object whose anchor is `anchor` in the world, snapped to `grid` if there is one: its
// position under the parent it has, or under another drop-parent, against that parent's anchor and carrying
// it ([ROOM-4]). The drop-parent is the one for where the object lands.
// A POI snapped to a room's wall belongs to that room ([UI-26g]); `wallRoom` names the room an earlier snap chose.
export function dropPatch(object: BoardObject | NewObject, anchor: Point, objects: Objects, grid = 0, wallRoom: ContainerObject | null = null): ObjectPatch {
  const { target, snapped, room } = snappedAnchor(object, anchor, objects, grid);
  const landed = snapped ?? target;
  const parent = wallRoom ?? room ?? dropParent(object, landed, objects);
  const parentId = parent ? parent.id : "";

  if (parentId === (object.parent ?? "")) {
    return snapped ? positionOnGrid(object, snapped, objects) : positionBy(object, target, objects);
  }

  const origin = parent ? worldAnchor(parent, objects) : { x: 0, y: 0 };

  return { parent: parentId, x: landed.x - origin.x, y: landed.y - origin.y };
}

// The anchor an object lands at, and the intersection it snaps to if it is not already exact: a `point`, `rect` or `ellipse` POI
// within reach of a room's wall lands centered on it, with no further snapping ([UI-26c], [UI-26e]); anything else
// snaps as `snappedCorner` says ([UI-8b] to [UI-8e]).
function snappedAnchor(object: BoardObject | NewObject, anchor: Point, objects: Objects, grid: number): { target: Point; snapped: Point | null; room: RoomObject | null } {
  if (object.kind === "poi" && object.props.shape !== "poly") {
    const half = { x: object.w / 2, y: object.h / 2 };
    const wall = wallSnap({ x: anchor.x + half.x, y: anchor.y + half.y }, objects, grid);

    if (wall) {
      return { target: { x: wall.point.x - half.x, y: wall.point.y - half.y }, snapped: null, room: wall.room };
    }
  }

  return { target: anchor, snapped: grid > 0 ? snappedCorner(object, anchor, grid) : null, room: null };
}

// The position previewing a drag of `object` to `anchor`, under the parent it has: where a drop lands it, wall included ([UI-26f]).
export function dragPosition(object: BoardObject | NewObject, anchor: Point, objects: Objects, grid = 0): Point {
  const { target, snapped } = snappedAnchor(object, anchor, objects, grid);

  return snapped ? positionOnGrid(object, snapped, objects) : positionBy(object, target, objects);
}

export interface WallSnap {
  point: Point;
  room: RoomObject;
}

interface WallCandidate {
  room: RoomObject;
  outline: Outline;
  distance: number;
  inside: boolean;
}

// Where a POI whose unsnapped center is `center` is centered when it snaps to a room's wall ([UI-26c], [UI-26d]), as
// `{point, room}` with the room whose outline it snapped to ([UI-26g]), or null when snapping is off or no room's drawn outline is
// within WALL_REACH of a grid period. The nearest outline wins, then the one containing `center`, then the topmost room; the point
// is the outline's nearest to the half-grid intersection nearest `center`.
export function wallSnap(center: Point, objects: Objects, grid: number): WallSnap | null {
  if (!(grid > 0)) {
    return null;
  }

  let best: WallCandidate | null = null;

  for (const room of objects.values()) {
    if (room.kind !== "room") {
      continue;
    }

    const outline = worldOutline(room, objects);
    const distance = outlineDistance(outline, center);
    if (distance > WALL_REACH * grid + EPSILON) {
      continue;
    }

    const candidate = { room, outline, distance, inside: outlineContains(outline, center) };
    if (best === null || wallPrecedes(candidate, best)) {
      best = candidate;
    }
  }

  return best && { point: outlineNearest(best.outline, gridPoint(center, snapPeriod("poi", grid))), room: best.room };
}

function wallPrecedes(candidate: WallCandidate, best: WallCandidate): boolean {
  if (Math.abs(candidate.distance - best.distance) > EPSILON) {
    return candidate.distance < best.distance;
  }

  if (candidate.inside !== best.inside) {
    return candidate.inside;
  }

  return byZThenId(candidate.room, best.room) > 0;
}

function outlineProps(object: BoardObject | NewObject): OutlineProps | undefined {
  return object.kind === "room" || object.kind === "poi" ? object.props : undefined;
}

// A `point` POI with an icon draws the icon in place of its dot, inside a circle this many times the dot's radius
// ([UI-31j]).
export const POINT_ICON_DOT_RATIO = 2;

// A `point` POI's drawn outline: its dot, of world radius `dot`, or the larger circle around its icon, around the point
// ([UI-31d]); the point alone for no radius.
function dotOutline(center: Point, dot: number, iconed: boolean): Outline {
  const radius = iconed ? dot * POINT_ICON_DOT_RATIO : dot;

  return radius > 0 ? { center, rot: 0, radii: { x: radius, y: radius } } : { polygon: [center] };
}

// An object's drawn outline in the world, turned with it: `polygon` vertices for rooms and POIs by their `shape`
// ([ROOM-10b], [ROOM-10f]) and for every other kind by its box, or `radii` and `rot` around `center` for an ellipse.
// A `point` POI is outlined by its dot, whose world radius `dot` is, or by the circle around its icon ([UI-31d]).
export function worldOutline(object: BoardObject | NewObject, objects: Objects, dot = 0): Outline {
  const anchor = worldAnchor(object, objects);
  const center = objectCenter(object, objects);
  const rot = object.rot || 0;
  const props = outlineProps(object);

  if (props?.shape === "point") {
    return dotOutline(center, dot, "icon" in props && props.icon !== undefined);
  }

  const polygon = object.kind === "hex"
    ? hexVertices(object.props.orientation, object)
    : outlinePolygon(props?.shape, object.w, object.h, props?.points);

  if (!polygon) {
    return { center, rot, radii: { x: object.w / 2, y: object.h / 2 } };
  }

  return { center, rot, polygon: polygon.map((vertex) => rotatedAround(center, { x: anchor.x + vertex.x, y: anchor.y + vertex.y }, rot)) };
}

// A `poly` room's or POI's vertices in the world, in drawing order, as they stand before any turn ([OBJ-16]).
export function polygonVertices(object: BoardObject | NewObject, objects: Objects): Point[] {
  const anchor = worldAnchor(object, objects);

  return (outlinePolygon("poly", object.w, object.h, outlineProps(object)?.points) ?? []).map((vertex) => ({ x: anchor.x + vertex.x, y: anchor.y + vertex.y }));
}

// The middle of each edge of a closed polygon, the edge from each vertex to the next.
export function edgeMiddles(vertices: readonly Point[]): Point[] {
  return vertices.map((vertex, index) => {
    const next = vertices[(index + 1) % vertices.length]!;

    return { x: (vertex.x + next.x) / 2, y: (vertex.y + next.y) / 2 };
  });
}

export interface FittedPolygon extends Box {
  points: Vertex[];
}

// The box that fits world `vertices`, positioned against `origin`, its parent's anchor, with the vertices as
// fractions of it ([OBJ-16]); null when they enclose no area.
export function fittedPolygon(vertices: readonly Point[], origin: Point = { x: 0, y: 0 }): FittedPolygon | null {
  const xs = vertices.map((vertex) => vertex.x);
  const ys = vertices.map((vertex) => vertex.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const w = Math.max(...xs) - left;
  const h = Math.max(...ys) - top;

  if (!(w > 0 && h > 0)) {
    return null;
  }

  return { x: left - origin.x, y: top - origin.y, w, h, points: vertices.map((vertex) => ({ x: (vertex.x - left) / w, y: (vertex.y - top) / h })) };
}

// The values of a `poly` room or POI whose vertices become world `vertices`: the box refitted to them and the
// points re-expressed against it ([UI-28]); null when they enclose no area.
export function reshapedPolygon(object: BoardObject | NewObject, vertices: readonly Point[], objects: Objects): (Box & { props: Props }) | null {
  const fitted = fittedPolygon(vertices, worldAnchor({ parent: object.parent, x: 0, y: 0 }, objects));
  if (!fitted) {
    return null;
  }

  const { points, ...box } = fitted;

  return { ...box, props: { ...object.props, points } as Props };
}

// A world point in an ellipse outline's own frame, scaled so that its boundary is the unit circle.
function onUnitCircle(outline: EllipseOutline, point: Point): Point {
  const local = rotatedAround(outline.center, point, -outline.rot);

  return { x: (local.x - outline.center.x) / outline.radii.x, y: (local.y - outline.center.y) / outline.radii.y };
}

// Whether a world point lies within a drawn outline, its boundary included.
export function outlineContains(outline: Outline, point: Point): boolean {
  if ("polygon" in outline) {
    return insidePolygon(point, outline.polygon);
  }

  const unit = onUnitCircle(outline, point);

  return unit.x * unit.x + unit.y * unit.y <= 1 + EPSILON;
}

// The center of area of a polygon, or null when it has none.
function polygonCentroid(polygon: readonly Point[]): Point | null {
  let area = 0;
  let x = 0;
  let y = 0;

  polygon.forEach((a, index) => {
    const b = polygon[(index + 1) % polygon.length]!;
    const cross = a.x * b.y - b.x * a.y;

    area += cross;
    x += (a.x + b.x) * cross;
    y += (a.y + b.y) * cross;
  });

  return area === 0 ? null : { x: x / (3 * area), y: y / (3 * area) };
}

// Where an outline's label sits by default: its centroid, or the box center when that lies outside it ([UI-15b]).
export function labelAnchor(outline: Outline, center: Point): Point {
  const centroid = "polygon" in outline ? polygonCentroid(outline.polygon) : null;

  return centroid && outlineContains(outline, centroid) ? centroid : center;
}

// A label's position moved by its `label_at` offset ([UI-31c]).
export function offsetLabel(props: { label_at?: LabelOffset } | undefined, at: Point): Point {
  const offset = props?.label_at;

  return offset ? { x: at.x + offset.dx, y: at.y + offset.dy } : at;
}

// A drawn label's block, `width` by `height` and centered on its position.
export interface DrawnLabel extends Point {
  width: number;
  height: number;
}

export function labelContains(label: DrawnLabel, point: Point): boolean {
  return Math.abs(point.x - label.x) <= label.width / 2 && Math.abs(point.y - label.y) <= label.height / 2;
}

// The point of an ellipse's boundary nearest a world point: the nearest of evenly spaced boundary points,
// refined between its neighbours.
function ellipseNearest(outline: EllipseOutline, point: Point): Point {
  const local = rotatedAround(outline.center, point, -outline.rot);
  const { x: rx, y: ry } = outline.radii;
  const at = (theta: number): Point => ({ x: outline.center.x + rx * Math.cos(theta), y: outline.center.y + ry * Math.sin(theta) });
  const apart = (theta: number): number => Math.hypot(at(theta).x - local.x, at(theta).y - local.y);

  const step = (2 * Math.PI) / ELLIPSE_SAMPLES;
  let best = 0;
  for (let index = 1; index < ELLIPSE_SAMPLES; index++) {
    if (apart(index * step) < apart(best)) {
      best = index * step;
    }
  }

  let low = best - step;
  let high = best + step;
  while (high - low > 1e-12) {
    const left = low + (high - low) / 3;
    const right = high - (high - low) / 3;
    if (apart(left) < apart(right)) {
      high = right;
    } else {
      low = left;
    }
  }

  return rotatedAround(outline.center, at((low + high) / 2), outline.rot);
}

function segmentNearest(point: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length));

  return { x: a.x + t * dx, y: a.y + t * dy };
}

function polygonNearest(polygon: readonly Point[], point: Point): Point {
  const nearests = polygon.map((vertex, index) => segmentNearest(point, vertex, polygon[(index + 1) % polygon.length]!));

  return nearests.reduce((best, candidate) => (Math.hypot(candidate.x - point.x, candidate.y - point.y) < Math.hypot(best.x - point.x, best.y - point.y) ? candidate : best));
}

// The point of a drawn outline nearest a world point, inside or out.
export function outlineNearest(outline: Outline, point: Point): Point {
  return "polygon" in outline ? polygonNearest(outline.polygon, point) : ellipseNearest(outline, point);
}

// The distance between a world point, inside or out, and a drawn outline.
export function outlineDistance(outline: Outline, point: Point): number {
  const nearest = outlineNearest(outline, point);

  return Math.hypot(nearest.x - point.x, nearest.y - point.y);
}

// Where the segment from `a` to `b` crosses a drawn outline, as fractions of the way from `a`, in ascending order.
export function outlineCrossings(outline: Outline, a: Point, b: Point): number[] {
  return ("polygon" in outline ? polygonCrossings(outline.polygon, a, b) : ellipseCrossings(outline, a, b)).sort((first, second) => first - second);
}

function polygonCrossings(polygon: readonly Point[], a: Point, b: Point): number[] {
  const crossings: number[] = [];
  const ray = { x: b.x - a.x, y: b.y - a.y };

  polygon.forEach((p, index) => {
    const q = polygon[(index + 1) % polygon.length]!;
    const edge = { x: q.x - p.x, y: q.y - p.y };
    const denominator = ray.x * edge.y - ray.y * edge.x;
    if (Math.abs(denominator) <= EPSILON) {
      return;
    }

    const t = ((p.x - a.x) * edge.y - (p.y - a.y) * edge.x) / denominator;
    const u = ((p.x - a.x) * ray.y - (p.y - a.y) * ray.x) / denominator;

    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
      crossings.push(t);
    }
  });

  return crossings;
}

function ellipseCrossings(outline: EllipseOutline, a: Point, b: Point): number[] {
  const from = onUnitCircle(outline, a);
  const to = onUnitCircle(outline, b);
  const d = { x: to.x - from.x, y: to.y - from.y };
  const quadratic = d.x * d.x + d.y * d.y;
  const linear = 2 * (from.x * d.x + from.y * d.y);
  const constant = from.x * from.x + from.y * from.y - 1;
  const discriminant = linear * linear - 4 * quadratic * constant;

  if (quadratic === 0 || discriminant < 0) {
    return [];
  }

  const root = Math.sqrt(discriminant);

  return [(-linear - root) / (2 * quadratic), (-linear + root) / (2 * quadratic)].filter((t) => t >= 0 && t <= 1);
}

function lengthsAlong(path: readonly Point[]): number[] {
  const lengths = [0];

  for (let index = 1; index < path.length; index++) {
    const a = path[index - 1]!;
    const b = path[index]!;

    lengths.push(lengths[index - 1]! + Math.hypot(b.x - a.x, b.y - a.y));
  }

  return lengths;
}

// The point a distance along a path.
export function pointAlong(path: readonly Point[], distance: number): Point {
  const lengths = lengthsAlong(path);

  for (let index = 1; index < path.length; index++) {
    if (distance <= lengths[index]! || index === path.length - 1) {
      const span = lengths[index]! - lengths[index - 1]!;
      const t = span === 0 ? 0 : Math.min(1, Math.max(0, (distance - lengths[index - 1]!) / span));
      const a = path[index - 1]!;
      const b = path[index]!;

      return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
    }
  }

  return path[0]!;
}

export function pathLength(path: readonly Point[]): number {
  return lengthsAlong(path).at(-1)!;
}

// The distances along a path at which it crosses a drawn outline, in ascending order.
export function crossingsAlong(path: readonly Point[], outline: Outline): number[] {
  const lengths = lengthsAlong(path);
  const crossings: number[] = [];

  for (let index = 1; index < path.length; index++) {
    const span = lengths[index]! - lengths[index - 1]!;

    for (const t of outlineCrossings(outline, path[index - 1]!, path[index]!)) {
      crossings.push(lengths[index - 1]! + t * span);
    }
  }

  return crossings;
}

// The part of a path between two distances along it.
export function subPath(path: readonly Point[], from: number, to: number): Point[] {
  const lengths = lengthsAlong(path);
  const inner = path.filter((_, index) => lengths[index]! > from && lengths[index]! < to);

  return [pointAlong(path, from), ...inner, pointAlong(path, to)];
}
