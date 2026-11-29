// What lies under a world point on the board as this seat shows it: objects, their labels, and the handles of the
// one selected object. Reaches are in CSS pixels, so they shrink in world units as the view zooms in.

import { labelContains } from "../domain/geometry";
import type { Corner } from "../domain/geometry";
import { isPolygon } from "../domain/model";
import type { BoardObject, LineObject, Point, PolygonObject } from "../domain/wire";
import { handlesOf } from "../render/handles";
import type { Handle, HandleRole } from "../render/handles";
import type { RenderItem } from "../render/layout";
import { HANDLE_REACH, LINE_REACH, entryAt, frameInteriorAt, handleAt } from "../render/pick";
import type { ToolContext } from "./context";

export function entryUnder(ctx: ToolContext, point: Point): RenderItem | undefined {
  return entryAt(ctx.renderList, point, ctx.reach(LINE_REACH));
}

// What the select tool hits at a point: the topmost object drawn there, else the frame whose empty interior holds it
// ([UI-7c], [FRAME-11b]).
export function selectableUnder(ctx: ToolContext, point: Point): RenderItem | undefined {
  return entryUnder(ctx, point) ?? frameInteriorAt(ctx.renderList, point);
}

// The selected frame whose empty interior holds a point, the smallest first, when nothing drawn is hit there
// ([FRAME-13]).
export function selectedFrameInteriorUnder(ctx: ToolContext, point: Point): RenderItem | undefined {
  return entryUnder(ctx, point) ? undefined : frameInteriorAt(ctx.renderList, point, (id) => ctx.selection.includes(id));
}

// The entry whose drawn label lies under a point, topmost first.
export function labelEntryUnder(ctx: ToolContext, point: Point): RenderItem | undefined {
  return [...ctx.renderList].reverse().find((entry) => "label" in entry && entry.label !== undefined && labelContains(entry.label, point));
}

// The one selected object and its entry, unless the selection is not exactly one object.
function onlySelected(ctx: ToolContext): { entry: RenderItem; object: BoardObject } | null {
  const ids = ctx.selection;
  const [id] = ids.length === 1 ? ids : [];
  const entry = id === undefined ? undefined : ctx.entryOf(id);
  const object = entry && ctx.shown.get(entry.id);

  return entry && object ? { entry, object } : null;
}

// The handles of the one selected object, as drawn and as grabbed; none unless exactly one object is selected.
export function selectedHandles(ctx: ToolContext): Handle[] {
  const selected = onlySelected(ctx);

  return selected ? handlesOf(selected.entry, selected.object) : [];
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
export function resizeHandleUnder(ctx: ToolContext, point: Point): ResizeHandle | null {
  const selected = onlySelected(ctx);
  const corners = withRole(selectedHandles(ctx), "corner");
  if (!selected || corners.length === 0) {
    return null;
  }

  const corner = handleAt({ center: selected.entry.center, corners: corners.map((handle) => handle.at) }, point, ctx.reach(HANDLE_REACH));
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
export function polygonHandleUnder(ctx: ToolContext, point: Point): PolygonHandle | null {
  const object = onlySelected(ctx)?.object;
  if (!isPolygon(object)) {
    return null;
  }

  const reach = ctx.reach(HANDLE_REACH);
  const handles = selectedHandles(ctx);
  const handle = firstNear(withRole(handles, "vertex"), point, reach) ?? firstNear(withRole(handles, "edge"), point, reach);

  return handle ? { object, index: handle.index, at: handle.at, edge: handle.role === "edge" } : null;
}

export interface LineEndHandle {
  line: LineObject;
  index: number;
  at: Point;
}

// The end of the one selected line that lies under a point, if any, at its resolved position.
export function lineEndUnder(ctx: ToolContext, point: Point): LineEndHandle | null {
  const selected = onlySelected(ctx);
  if (selected?.object.kind !== "line") {
    return null;
  }

  const reach = ctx.reach(HANDLE_REACH);
  const [nearest] = withRole(selectedHandles(ctx), "end")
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
export function lineBendUnder(ctx: ToolContext, point: Point): LineBendHandle | null {
  const selected = onlySelected(ctx);
  if (selected?.object.kind !== "line") {
    return null;
  }

  const reach = ctx.reach(HANDLE_REACH);
  const handles = selectedHandles(ctx);
  const handle = firstNear(withRole(handles, "bend"), point, reach) ?? firstNear(withRole(handles, "span"), point, reach);

  return handle ? { line: selected.object, index: handle.index, at: handle.at, insert: handle.role === "span" } : null;
}

// The label of the one selected object, when it lies under a point.
export function selectedLabelUnder(ctx: ToolContext, point: Point): { object: BoardObject; at: Point } | null {
  const selected = onlySelected(ctx);
  const label = selected && "label" in selected.entry ? selected.entry.label : undefined;

  return selected && label && labelContains(label, point) ? { object: selected.object, at: { x: label.x, y: label.y } } : null;
}
