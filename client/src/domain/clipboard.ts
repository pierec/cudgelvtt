// Copying one object to the system clipboard and pasting it as new ones ([UI-34] to [UI-34n]).

import { dropPatch, worldAnchor } from "./geometry";
import type { Objects } from "./geometry";
import { lineEnds } from "./lines";
import { byZThenId } from "./order";
import type { BoardObject, NewObject, ObjectKind, Point } from "./wire";

// A snapshot of a copied object as it was when copied: world-parented at its world anchor, a line's ends all Free
// ([UI-34j]), and a room's children kept against the room ([UI-34i]).
export interface Clipping {
  object: NewObject;
  center: Point;
  children: NewObject[];
}

export const CLIPPING_TYPE = "application/x-cudgelvtt+json";

const NO_GRID_STEP = 20;
const OBJECT_KINDS: readonly string[] = ["room", "line", "image", "note", "poi"] satisfies ObjectKind[];
const OBJECT_NUMBERS = ["x", "y", "w", "h"];

function withoutZ(object: BoardObject): NewObject {
  const { z: _z, ...rest } = object;

  return rest as NewObject;
}

function detached(line: Extract<BoardObject, { kind: "line" }>, objects: Objects): { object: NewObject; center: Point } {
  const ends = lineEnds(line, objects);
  const anchor = worldAnchor(line, objects);
  const points = ends.map((end) => ({ dx: end.x - anchor.x, dy: end.y - anchor.y }));
  const first = ends.at(0) ?? anchor;
  const last = ends.at(-1) ?? anchor;
  const center = { x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 };

  return { object: { ...withoutZ(line), parent: "", x: anchor.x, y: anchor.y, props: { ...line.props, points } } as NewObject, center };
}

export function copyOf(id: string, objects: Objects): Clipping | null {
  const original = objects.get(id);
  if (!original) {
    return null;
  }

  if (original.kind === "line") {
    return { ...detached(original, objects), children: [] };
  }

  const anchor = worldAnchor(original, objects);
  const children = original.kind === "room" ? [...objects.values()].filter((child) => child.parent === id).sort(byZThenId).map(withoutZ) : [];

  return {
    object: { ...withoutZ(original), parent: "", x: anchor.x, y: anchor.y },
    center: { x: anchor.x + original.w / 2, y: anchor.y + original.h / 2 },
    children,
  };
}

// Where the pasted copy's world anchor goes: its center on the pointer ([UI-34d]), or one grid step right of and
// below the copied object when the pointer is off the board ([UI-34f]).
function pastedAnchor(clipping: Clipping, at: Point | null, gridPeriod: number): Point {
  const { object, center } = clipping;

  if (at) {
    return { x: at.x - (center.x - object.x), y: at.y - (center.y - object.y) };
  }

  const step = gridPeriod > 0 ? gridPeriod : NO_GRID_STEP;

  return { x: object.x + step, y: object.y + step };
}

// The objects one paste adds, in the order to send them: the copy, then its children under it ([UI-34i]). The copy
// lands as a dropped object does, snapped to `grid` and parented by where it lands ([UI-34e]).
export function pasted(clipping: Clipping, at: Point | null, objects: Objects, grid: number, gridPeriod: number, newId: () => string): [NewObject, ...NewObject[]] {
  const anchor = pastedAnchor(clipping, at, gridPeriod);
  const moved = { ...clipping.object, id: newId(), x: anchor.x, y: anchor.y } as NewObject;
  const copy = { ...moved, ...dropPatch(moved, anchor, objects, grid) } as NewObject;
  const children = clipping.children.map((child) => ({ ...child, id: newId(), parent: copy.id }) as NewObject);

  return [copy, ...children];
}

// The clipboard text for a copy made in `chamber` ([UI-34m]).
export function clippingText(clipping: Clipping, chamber: string): string {
  return JSON.stringify({ v: 1, chamber, clipping });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value);
}

function isNewObject(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.kind === "string" &&
    OBJECT_KINDS.includes(value.kind) &&
    OBJECT_NUMBERS.every((key) => isFiniteNumber(value[key])) &&
    isRecord(value.props)
  );
}

function isPoint(value: unknown): value is Point {
  return isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y);
}

// Clipboard text is untrusted: only a well-formed clipping of this client's format is accepted.
export function clippingFrom(text: string): { clipping: Clipping; chamber: string } | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  if (!isRecord(parsed) || parsed.v !== 1 || typeof parsed.chamber !== "string" || !isRecord(parsed.clipping)) {
    return null;
  }

  const { object, center, children } = parsed.clipping;
  if (!isNewObject(object) || !isPoint(center) || !Array.isArray(children) || !children.every(isNewObject)) {
    return null;
  }

  return { clipping: parsed.clipping as unknown as Clipping, chamber: parsed.chamber };
}

export function holdsImage(clipping: Clipping): boolean {
  return clipping.object.kind === "image" || clipping.children.some((child) => child.kind === "image");
}
