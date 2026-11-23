// What lies under a world point on the board as this tab shows it: objects, their labels, and the handles of the
// one selected object. Reaches are in CSS pixels, so they shrink in world units as the view zooms in.

import { labelContains } from "../../domain/geometry";
import type { Corner } from "../../domain/geometry";
import { isPolygon } from "../../domain/model";
import { viewScale } from "../../domain/view";
import type { BoardObject, LineObject, Point, PolygonObject } from "../../domain/wire";
import type { Handle, HandleRole } from "../../render/handles";
import type { RenderItem } from "../../render/layout";
import { HANDLE_REACH, LINE_REACH, entryAt, handleAt } from "../../render/pick";
import type { Chamber } from "../../state/chamber.svelte";

export function entryUnder(chamber: Chamber, point: Point): RenderItem | undefined {
  return entryAt(chamber.board.renderList, point, LINE_REACH / viewScale(chamber.board.view));
}

// The entry whose drawn label lies under a point, topmost first.
export function labelEntryUnder(chamber: Chamber, point: Point): RenderItem | undefined {
  return [...chamber.board.renderList].reverse().find((entry) => "label" in entry && entry.label !== undefined && labelContains(entry.label, point));
}

function onlySelected(chamber: Chamber): { entry: RenderItem; object: BoardObject } | null {
  const ids = chamber.selection.ids;
  const [id] = ids.length === 1 ? ids : [];
  const entry = id === undefined ? undefined : chamber.board.entryOf(id);
  const object = entry && chamber.board.shown.get(entry.id);

  return entry && object ? { entry, object } : null;
}

function withRole(handles: readonly Handle[], role: HandleRole): Handle[] {
  return handles.filter((handle) => handle.role === role);
}

function firstNear(handles: readonly Handle[], point: Point, reach: number): Handle | undefined {
  return handles.find(({ at }) => Math.hypot(at.x - point.x, at.y - point.y) <= reach);
}

export interface ResizeHandle {
  object: BoardObject;
  corner: Corner;
  at: Point;
}

// The resize handle of the one selected object that lies under a point, if any.
export function resizeHandleUnder(chamber: Chamber, point: Point): ResizeHandle | null {
  const selected = onlySelected(chamber);
  const corners = withRole(chamber.handles(), "corner");
  if (!selected || corners.length === 0) {
    return null;
  }

  const corner = handleAt({ center: selected.entry.center, corners: corners.map((handle) => handle.at) }, point, HANDLE_REACH / viewScale(chamber.board.view));
  const handle = corners[corner];

  return handle ? { object: selected.object, corner: handle.index as Corner, at: handle.at } : null;
}

export interface PolygonHandle {
  object: PolygonObject;
  index: number;
  at: Point;
  edge: boolean;
}

// The vertex or edge handle of the one selected `poly` room or POI that lies under a point, if any: `index` is
// the vertex, or for an edge handle the vertex the edge starts at.
export function polygonHandleUnder(chamber: Chamber, point: Point): PolygonHandle | null {
  const object = onlySelected(chamber)?.object;
  if (!isPolygon(object)) {
    return null;
  }

  const reach = HANDLE_REACH / viewScale(chamber.board.view);
  const handles = chamber.handles();
  const handle = firstNear(withRole(handles, "vertex"), point, reach) ?? firstNear(withRole(handles, "edge"), point, reach);

  return handle ? { object, index: handle.index, at: handle.at, edge: handle.role === "edge" } : null;
}

export interface LineEndHandle {
  line: LineObject;
  index: number;
  at: Point;
}

// The end of the one selected line that lies under a point, if any, at its resolved position.
export function lineEndUnder(chamber: Chamber, point: Point): LineEndHandle | null {
  const selected = onlySelected(chamber);
  if (selected?.object.kind !== "line") {
    return null;
  }

  const reach = HANDLE_REACH / viewScale(chamber.board.view);
  const [nearest] = withRole(chamber.handles(), "end")
    .map(({ at, index }) => ({ index, at, distance: Math.hypot(at.x - point.x, at.y - point.y) }))
    .sort((a, b) => a.distance - b.distance);

  return nearest && nearest.distance <= reach ? { line: selected.object, index: nearest.index, at: nearest.at } : null;
}

export interface LineBendHandle {
  line: LineObject;
  index: number;
  at: Point;
  insert: boolean;
}

// The bend handle, or the handle in the middle of a span, of the one selected line that lies under a point, if any:
// `index` is the bend, or for a span's handle the index a bend inserted there takes.
export function lineBendUnder(chamber: Chamber, point: Point): LineBendHandle | null {
  const selected = onlySelected(chamber);
  if (selected?.object.kind !== "line") {
    return null;
  }

  const reach = HANDLE_REACH / viewScale(chamber.board.view);
  const handles = chamber.handles();
  const handle = firstNear(withRole(handles, "bend"), point, reach) ?? firstNear(withRole(handles, "span"), point, reach);

  return handle ? { line: selected.object, index: handle.index, at: handle.at, insert: handle.role === "span" } : null;
}

// The label of the one selected object, when it lies under a point.
export function selectedLabelUnder(chamber: Chamber, point: Point): { object: BoardObject; at: Point } | null {
  const selected = onlySelected(chamber);
  const label = selected && "label" in selected.entry ? selected.entry.label : undefined;

  return selected && label && labelContains(label, point) ? { object: selected.object, at: { x: label.x, y: label.y } } : null;
}
