// What lies under a world point on the board as this tab shows it: objects, their labels, and the handles of the
// one selected object. Reaches are in CSS pixels, so they shrink in world units as the view zooms in.

import { MAX_POLYGON_POINTS, edgeMiddles, labelContains, polygonVertices } from "../../domain/geometry";
import { MAX_LINE_BENDS } from "../../domain/lines";
import type { Corner } from "../../domain/geometry";
import { isPolygon, isResizable } from "../../domain/model";
import { viewScale } from "../../domain/view";
import type { BoardObject, LineObject, Point, PolygonObject } from "../../domain/wire";
import type { RenderItem } from "../../render/layout";
import { HANDLE_REACH, LINE_REACH, entryAt, handleAt } from "../../render/pick";
import type { BoardStore } from "../../state/board.svelte";

export function entryUnder(store: BoardStore, point: Point): RenderItem | undefined {
  return entryAt(store.renderList, point, LINE_REACH / viewScale(store.view));
}

// The entry whose drawn label lies under a point, topmost first.
export function labelEntryUnder(store: BoardStore, point: Point): RenderItem | undefined {
  return [...store.renderList].reverse().find((entry) => "label" in entry && entry.label !== undefined && labelContains(entry.label, point));
}

function onlySelected(store: BoardStore): { entry: RenderItem; object: BoardObject } | null {
  const [id] = store.selection.length === 1 ? store.selection : [];
  const entry = id === undefined ? undefined : store.entryOf(id);
  const object = entry && store.shown.get(entry.id);

  return entry && object ? { entry, object } : null;
}

export interface ResizeHandle {
  object: BoardObject;
  corner: Corner;
  at: Point;
}

// The resize handle of the one selected object that lies under a point, if any.
export function resizeHandleUnder(store: BoardStore, point: Point): ResizeHandle | null {
  const selected = onlySelected(store);
  if (!selected || !isResizable(selected.object) || isPolygon(selected.object)) {
    return null;
  }

  const corner = handleAt(selected.entry, point, HANDLE_REACH / viewScale(store.view));

  return corner < 0 ? null : { object: selected.object, corner: corner as Corner, at: selected.entry.corners[corner as Corner] };
}

export interface PolygonHandle {
  object: PolygonObject;
  index: number;
  at: Point;
  edge: boolean;
}

// The vertex or edge handle of the one selected `poly` room or POI that lies under a point, if any: `index` is
// the vertex, or for an edge handle the vertex the edge starts at. A turned polygon offers none.
export function polygonHandleUnder(store: BoardStore, point: Point): PolygonHandle | null {
  const object = onlySelected(store)?.object;
  if (!isPolygon(object) || object.rot) {
    return null;
  }

  const reach = HANDLE_REACH / viewScale(store.view);
  const near = (at: Point): boolean => Math.hypot(at.x - point.x, at.y - point.y) <= reach;
  const vertices = polygonVertices(object, store.shown);
  const vertex = vertices.findIndex(near);

  if (vertex >= 0) {
    return { object, index: vertex, at: vertices[vertex]!, edge: false };
  }

  if (vertices.length >= MAX_POLYGON_POINTS) {
    return null;
  }

  const middles = edgeMiddles(vertices);
  const edge = middles.findIndex(near);

  return edge < 0 ? null : { object, index: edge, at: middles[edge]!, edge: true };
}

export interface LineEndHandle {
  line: LineObject;
  index: number;
  at: Point;
}

// The end of the one selected line that lies under a point, if any, at its resolved position.
export function lineEndUnder(store: BoardStore, point: Point): LineEndHandle | null {
  const selected = onlySelected(store);
  if (!selected || selected.object.kind !== "line" || selected.entry.kind !== "line") {
    return null;
  }

  const reach = HANDLE_REACH / viewScale(store.view);
  const [nearest] = selected.entry.ends
    .map((at, index) => ({ index, at, distance: Math.hypot(at.x - point.x, at.y - point.y) }))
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
// `index` is the bend, or for a span's handle the index a bend inserted there takes. A line with as many bends as
// it may have offers no span handles.
export function lineBendUnder(store: BoardStore, point: Point): LineBendHandle | null {
  const selected = onlySelected(store);
  if (!selected || selected.object.kind !== "line" || selected.entry.kind !== "line") {
    return null;
  }

  const { bends, middles } = selected.entry;
  const reach = HANDLE_REACH / viewScale(store.view);
  const near = (at: Point): boolean => Math.hypot(at.x - point.x, at.y - point.y) <= reach;
  const bend = bends.findIndex(near);

  if (bend >= 0) {
    return { line: selected.object, index: bend, at: bends[bend]!, insert: false };
  }

  const middle = bends.length < MAX_LINE_BENDS ? middles.findIndex(near) : -1;

  return middle < 0 ? null : { line: selected.object, index: middle, at: middles[middle]!, insert: true };
}

// The label of the one selected object, when it lies under a point.
export function selectedLabelUnder(store: BoardStore, point: Point): { object: BoardObject; at: Point } | null {
  const selected = onlySelected(store);
  const label = selected && "label" in selected.entry ? selected.entry.label : undefined;

  return selected && label && labelContains(label, point) ? { object: selected.object, at: { x: label.x, y: label.y } } : null;
}
