// Copying the selected objects to the system clipboard and pasting them as new ones ([UI-34] to [UI-34p], ADR 0037).

import { GRID_PERIOD, dropPatch, snappedCorner, worldAnchor } from "./geometry";
import type { Objects } from "./geometry";
import { hexGuideOf, hexLattice, hexSize, isHexOrientation, regularHex } from "./hex";
import { groupLandingPatches, groupOffset } from "./group";
import { lineEnds } from "./lines";
import { byZThenId } from "./order";
import { isFilledContainer } from "./wire";
import type { BoardObject, LineEnd, LineObject, NewObject, ObjectKind, Point } from "./wire";

// A snapshot of copied objects as they were when copied, in the order to add them: each top-level object
// world-parented at its world anchor, a room's or frame's children after it and against it, a frame's rooms' children
// after those rooms ([UI-34i]), and lines, a container's included, after the objects they stay attached to ([UI-34o]). `center` is the center of the box bounding them ([UI-34d]).
export interface Clipping {
  objects: NewObject[];
  center: Point;
}

// What one paste adds, in the order to send it, and the objects it selects at the paste ([UI-34h]).
export interface Paste {
  objects: NewObject[];
  selection: string[];
}

export const CLIPPING_TYPE = "application/x-cudgelvtt+json";

const OBJECT_KINDS: readonly string[] = ["room", "hex", "line", "image", "note", "poi", "frame"] satisfies ObjectKind[];
const OBJECT_NUMBERS = ["x", "y", "w", "h"];

function withoutZ(object: BoardObject): NewObject {
  const { z: _z, ...rest } = object;

  return rest as NewObject;
}

function worldParented(object: BoardObject, objects: Objects): NewObject {
  const anchor = worldAnchor(object, objects);

  return { ...withoutZ(object), parent: "", x: anchor.x, y: anchor.y } as NewObject;
}

// A room's children, or a frame's followed by its rooms' children, each after its own container ([UI-34i]).
function childrenOf(object: BoardObject, objects: Objects): BoardObject[] {
  if (!isFilledContainer(object.kind) && object.kind !== "frame") {
    return [];
  }

  const children = [...objects.values()].filter((child) => child.parent === object.id).sort(byZThenId);

  return [...children, ...children.flatMap((child) => (isFilledContainer(child.kind) ? childrenOf(child, objects) : []))];
}

function hasChosenAncestor(object: BoardObject, chosenIds: ReadonlySet<string>, objects: Objects): boolean {
  const parent = objects.get(object.parent);

  return parent !== undefined && (chosenIds.has(parent.id) || hasChosenAncestor(parent, chosenIds, objects));
}

// A line whose ends stay attached to the objects in the copy, any other end Free where it was ([UI-34j], [UI-34o]).
// `placed` is the line as it goes into the copy, world-parented or still its room's child.
function lineCopy(line: LineObject, placed: NewObject, copied: ReadonlySet<string>, objects: Objects): NewObject {
  const ends = lineEnds(line, objects);
  const anchor = worldAnchor(line, objects);
  const points = line.props.points.map((end, index): LineEnd => {
    if ("object" in end && copied.has(end.object)) {
      return end;
    }

    const at = ends[index] ?? anchor;

    return { dx: at.x - anchor.x, dy: at.y - anchor.y };
  });

  return { ...placed, props: { ...line.props, points } } as NewObject;
}

function isLine(object: BoardObject): object is LineObject {
  return object.kind === "line";
}

function placedAmong(objects: readonly NewObject[]): Objects {
  return new Map(objects.map((object) => [object.id, object])) as unknown as Objects;
}

// The center of the box bounding the copied objects, a line bounded by its ends ([UI-34d]).
function boundingCenter(objects: readonly NewObject[]): Point {
  const placed = placedAmong(objects);
  const corners = objects.flatMap((object): Point[] => {
    if (object.kind === "line") {
      return lineEnds(object, placed);
    }

    const anchor = worldAnchor(object, placed);

    return [anchor, { x: anchor.x + object.w, y: anchor.y + object.h }];
  });

  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);

  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

// The selected objects as a copy, or none when nothing is selected ([UI-34], [UI-34c]). A selected object whose room
// or frame, or whose room's frame, is selected too comes only as that container's descendant ([UI-34p]).
export function copyOf(selection: readonly string[], objects: Objects): Clipping | null {
  const chosen = selection.map((id) => objects.get(id)).filter((object): object is BoardObject => object !== undefined);
  const chosenIds = new Set(chosen.map((object) => object.id));
  const topLevel = chosen.filter((object) => !hasChosenAncestor(object, chosenIds, objects));
  const children = topLevel.flatMap((object) => childrenOf(object, objects));
  const withChildren = (object: BoardObject): NewObject[] => [worldParented(object, objects), ...childrenOf(object, objects).filter((child) => !isLine(child)).map(withoutZ)];
  const copied = topLevel.filter((object) => !isLine(object)).flatMap(withChildren);
  const copiedIds = new Set(copied.map((object) => object.id));
  const lines = [
    ...topLevel.filter(isLine).map((line) => lineCopy(line, worldParented(line, objects), copiedIds, objects)),
    ...children.filter(isLine).map((line) => lineCopy(line, withoutZ(line), copiedIds, objects)),
  ];
  const all = [...copied, ...lines];

  return all.length > 0 ? { objects: all, center: boundingCenter(all) } : null;
}

// The copy under new ids, each `parent` and Attached end renamed with it ([UI-34o]).
function renamed(objects: readonly NewObject[], newId: () => string): NewObject[] {
  const names = new Map(objects.map((object) => [object.id, newId()]));
  const rename = (id: string): string => names.get(id) ?? id;

  return objects.map((object) => {
    const copy = { ...object, id: rename(object.id), parent: object.parent === "" ? "" : rename(object.parent) } as NewObject;

    if (copy.kind !== "line") {
      return copy;
    }

    const points = copy.props.points.map((end) => ("object" in end ? { object: rename(end.object) } : end));

    return { ...copy, props: { ...copy.props, points } };
  });
}

// How far the paste carries the copy: its center onto the pointer ([UI-34d]), or one square right and down when
// the pointer is off the board ([UI-34f]).
function pasteTravel(center: Point, at: Point | null): Point {
  if (at) {
    return { x: at.x - center.x, y: at.y - center.y };
  }

  return { x: GRID_PERIOD, y: GRID_PERIOD };
}

// One object lands as a dropped one does ([UI-34e]).
function landedAlone(object: NewObject, travel: Point, objects: Objects, grid: number): NewObject {
  const anchor = { x: object.x + travel.x, y: object.y + travel.y };
  const moved = { ...object, ...anchor } as NewObject;

  return { ...moved, ...dropPatch(moved, anchor, objects, grid) } as NewObject;
}

// Several objects land as a group move drops them, the first copied being the dragged one ([UI-34e]); a line lands by
// where its ends lie, wherever the objects they attach to in the copy land ([ROOM-2b]).
function landedTogether(topLevel: readonly NewObject[], copy: readonly NewObject[], travel: Point, objects: Objects, grid: number): NewObject[] {
  const movers = topLevel as unknown as BoardObject[];
  const offset = groupOffset(movers[0]!, travel, objects, grid);
  const among: Objects = new Map([...objects, ...placedAmong(copy.filter((object) => object.parent !== ""))]);
  const patches = groupLandingPatches(movers, offset, among);

  return topLevel.map((object) => ({ ...object, ...patches.get(object.id) }) as NewObject);
}

// Where an object goes among a paste's adds: frames, then rooms, before anything that may be parented to them, lines
// after the objects they attach to, and otherwise in copy order, which keeps the copied stacking.
function addRank(object: NewObject): number {
  return object.kind === "frame" ? 0 : isFilledContainer(object.kind) ? 1 : object.kind === "line" ? 3 : 2;
}

function addOrder(a: NewObject, b: NewObject): number {
  return addRank(a) - addRank(b);
}

// The objects one paste adds and selects ([UI-34d] to [UI-34p]). Rooms go first, as a pasted object may land in a
// pasted room, and lines last, after the objects they are attached to.
export function pasted(clipping: Clipping, at: Point | null, objects: Objects, grid: number, newId: () => string): Paste {
  const copy = renamed(clipping.objects, newId);
  const topLevel = copy.filter((object) => object.parent === "");
  const lead = topLevel[0]!;
  let travel = pasteTravel(clipping.center, at);

  if (at === null && grid > 0 && lead.kind === "hex") {
    const { orientation, size } = hexGuideOf(lead);
    const { neighbor } = hexLattice(orientation, hexSize(orientation, size));
    const snapped = snappedCorner(lead, lead, grid);
    travel = { x: snapped.x - lead.x + neighbor.x, y: snapped.y - lead.y + neighbor.y };
    grid = 0; // The lead is already on the intended neighbor; only parent the landed objects.
  }

  const landed = topLevel.length === 1 ? [landedAlone(topLevel[0]!, travel, objects, grid)] : landedTogether(topLevel, copy, travel, objects, grid);
  const landedById = new Map(landed.map((object) => [object.id, object]));
  const added = copy.map((object) => landedById.get(object.id) ?? object).sort(addOrder);

  return { objects: added, selection: topLevel.map((object) => object.id) };
}

// The clipboard text for a copy made in `chamber` ([UI-34m]).
export function clippingText(clipping: Clipping, chamber: string): string {
  return JSON.stringify({ v: 2, chamber, clipping });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNewObject(value: unknown): value is Record<string, unknown> & { props: Record<string, unknown> } {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.parent === "string" &&
    typeof value.kind === "string" &&
    OBJECT_KINDS.includes(value.kind) &&
    OBJECT_NUMBERS.every((key) => isFiniteNumber(value[key])) &&
    isRecord(value.props)
  );
}

function isPoint(value: unknown): value is Point {
  return isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y);
}

function endsNameOnly(points: unknown, earlier: ReadonlySet<string>): boolean {
  return Array.isArray(points) && points.every((end) => isRecord(end) && (!("object" in end) || (typeof end.object === "string" && earlier.has(end.object))));
}

function isCopiedHex(object: Record<string, unknown> & { props: Record<string, unknown> }): boolean {
  const { w, h, rot, props } = object;
  const { orientation, label, color } = props;

  return rot === 0 && isFiniteNumber(w) && isFiniteNumber(h) && isHexOrientation(orientation) && regularHex(orientation, { w, h })
    && typeof label === "string" && typeof color === "string";
}

// Whether `objects` is a copy that adds as one batch: unique ids, every `parent` and Attached end naming an earlier
// object of the copy.
function isCopy(objects: unknown): objects is NewObject[] {
  if (!Array.isArray(objects) || objects.length === 0) {
    return false;
  }

  const earlier = new Set<string>();

  for (const object of objects) {
    if (!isNewObject(object) || earlier.has(object.id as string)) {
      return false;
    }

    if (object.parent !== "" && !earlier.has(object.parent as string)) {
      return false;
    }

    if (object.kind === "hex" && !isCopiedHex(object)) {
      return false;
    }

    if (object.kind === "line" && !endsNameOnly(object.props.points, earlier)) {
      return false;
    }

    earlier.add(object.id as string);
  }

  return true;
}

// Clipboard text is untrusted: only a well-formed clipping of this client's format is accepted.
export function clippingFrom(text: string): { clipping: Clipping; chamber: string } | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  if (!isRecord(parsed) || parsed.v !== 2 || typeof parsed.chamber !== "string" || !isRecord(parsed.clipping)) {
    return null;
  }

  const { objects, center } = parsed.clipping;
  if (!isPoint(center) || !isCopy(objects)) {
    return null;
  }

  return { clipping: { objects, center }, chamber: parsed.chamber };
}

export function holdsImage(clipping: Clipping): boolean {
  return clipping.objects.some((object) => object.kind === "image");
}
