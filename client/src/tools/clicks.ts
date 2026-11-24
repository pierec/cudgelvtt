// What a click, a double click or a dropped file does with each tool.

import { MIN_POLYGON_POINTS, dropPatch, gridPoint, polygonVertices, reshapedPolygon, snapPeriod, wallSnap } from "../domain/geometry";
import { withBends } from "../domain/lines";
import { newClickedRoom, newPoi, newImage, newNote, poiShapeOf, roomShapeOf } from "../domain/model";
import type { BoxKind } from "../domain/model";
import type { AddingAction } from "../domain/selection-on-echo";
import { UPLOAD_UNANSWERED, newId } from "../domain/sync";
import type { BoardObject, LineProps, NewObject, ObjectPatch, Point, UploadedImage } from "../domain/wire";
import { updateOf } from "../domain/wire";
import type { RenderItem } from "../render/layout";
import { noteCaretAt } from "../render/note-caret";
import type { Tool, ToolContext } from "./context";
import { entryUnder, lineBendUnder, polygonHandleUnder, resizeHandleUnder } from "./handles";
import { drawnOn } from "./polygon";
import type { Drawing } from "./polygon";

// Adds `object`, shown where it lands until its `add` is echoed or refused.
function place(ctx: ToolContext, object: NewObject, action?: AddingAction): void {
  ctx.submit([{ type: "add", object }], action);
}

function patch(ctx: ToolContext, object: BoardObject, values: ObjectPatch): void {
  ctx.submit([updateOf(object, values)]);
}

// A click selects the object it hits, or nothing; with Shift held it adds the object to the selection or removes it
// ([UI-7], [UI-7d]).
function selectAt(ctx: ToolContext, point: Point, shift: boolean): boolean {
  const hit = entryUnder(ctx, point);

  if (!hit) {
    if (!shift) {
      ctx.select([]);
    }
  } else if (!shift) {
    ctx.select([hit.id]);
  } else {
    ctx.toggle(hit.id);
  }

  return hit !== undefined;
}

function selectWithTool(ctx: ToolContext, point: Point, shift: boolean): void {
  if (selectAt(ctx, point, shift)) {
    ctx.toolDone();
  }
}

function clickToSelect(ctx: ToolContext, point: Point, shift: boolean): void {
  if (!resizeHandleUnder(ctx, point) && !polygonHandleUnder(ctx, point)) {
    selectAt(ctx, point, shift);
  }
}

// A polygon is drawn one click at a time: a click that does not select starts one, snapped as the kind snaps
// ([UI-27], [UI-8c]), and each later click goes to the polygon being drawn. A click on an object that `selects`
// selects it instead ([UI-24c], [UI-26b]).
function clickPolygonTool(ctx: ToolContext, kind: BoxKind, clicked: Point, shift: boolean, selects: (entry: RenderItem) => boolean): Drawing | null {
  const hit = entryUnder(ctx, clicked);

  if (hit && selects(hit)) {
    selectWithTool(ctx, clicked, shift);
    return null;
  }

  return drawnOn(ctx, { kind, vertices: [] }, clicked);
}

function placeNoteOrSelect(ctx: ToolContext, clicked: Point, shift: boolean): void {
  if (entryUnder(ctx, clicked)?.kind === "note") {
    selectWithTool(ctx, clicked, shift);
    return;
  }

  const at = gridPoint(clicked, ctx.grid());
  const note = newNote(newId(), at.x, at.y);
  const placed = { ...note, ...dropPatch(note, at, ctx.shown) } as NewObject;

  place(ctx, placed);
  ctx.toolDone();
  ctx.requestNote(placed.id);
}

const isPoi = (entry: RenderItem): boolean => entry.kind === "poi";

// With the POI tool, a click on a POI selects it; anywhere else it places a POI, or set to `polygon`, starts one
// ([UI-26b]).
function clickPoiTool(ctx: ToolContext, clicked: Point, shift: boolean): Drawing | null {
  if (poiShapeOf(ctx.toolStyle()) === "poly") {
    return clickPolygonTool(ctx, "poi", clicked, shift, isPoi);
  }

  placePoiOrSelect(ctx, clicked, shift);

  return null;
}

// A `point` or `rect` POI lands on a room's wall within reach, or else on the half-grid ([UI-26], [UI-26c], [UI-26h]).
function placePoiOrSelect(ctx: ToolContext, clicked: Point, shift: boolean): void {
  const hit = entryUnder(ctx, clicked);
  if (hit && isPoi(hit)) {
    selectWithTool(ctx, clicked, shift);
    return;
  }

  const grid = ctx.grid();
  const wall = wallSnap(clicked, ctx.shown, grid);
  const center = wall?.point ?? gridPoint(clicked, snapPeriod("poi", grid));
  const poi = newPoi(newId(), center, ctx.toolStyle());

  place(ctx, { ...poi, ...dropPatch(poi, { x: poi.x, y: poi.y }, ctx.shown, 0, wall?.room ?? null) } as NewObject);
  ctx.toolDone();
}

// With the room tool, a click on an object selects it ([UI-24c]); on empty board it places a room of the tool's size
// centered on the click ([UI-60]), or set to `polygon`, starts one ([UI-27]).
function clickRoomTool(ctx: ToolContext, clicked: Point, shift: boolean): Drawing | null {
  if (roomShapeOf(ctx.toolStyle()) === "poly") {
    return clickPolygonTool(ctx, "room", clicked, shift, () => true);
  }

  if (entryUnder(ctx, clicked)) {
    selectWithTool(ctx, clicked, shift);
    return null;
  }

  const room = newClickedRoom(newId(), clicked, ctx.grid(), ctx.toolStyle());

  place(ctx, { ...room, ...dropPatch(room, { x: room.x, y: room.y }, ctx.shown) } as NewObject);
  ctx.toolDone();

  return null;
}

// What a click does with `tool` while no polygon is being drawn; the polygon it starts, if any.
export function clickWithTool(ctx: ToolContext, tool: Tool, clicked: Point, shift: boolean): Drawing | null {
  switch (tool) {
    case "select":
      clickToSelect(ctx, clicked, shift);
      return null;
    case "room":
      return clickRoomTool(ctx, clicked, shift);
    case "line":
      selectWithTool(ctx, clicked, shift);
      return null;
    case "note":
      placeNoteOrSelect(ctx, clicked, shift);
      return null;
    case "poi":
      return clickPoiTool(ctx, clicked, shift);
    default:
      return null;
  }
}

// Double-clicking a vertex handle of the selected polygon removes that vertex, keeping at least three ([UI-28c]).
function removePolygonVertex(ctx: ToolContext, point: Point): boolean {
  const handle = polygonHandleUnder(ctx, point);
  if (!handle || handle.edge) {
    return false;
  }

  const vertices = polygonVertices(handle.object, ctx.shown);
  const values = vertices.length > MIN_POLYGON_POINTS ? reshapedPolygon(handle.object, vertices.filter((_, index) => index !== handle.index), ctx.shown) : null;

  if (values) {
    patch(ctx, handle.object, values);
  }

  return true;
}

// Double-clicking a bend handle of the selected line removes that bend ([UI-55]).
function removeLineBend(ctx: ToolContext, point: Point): boolean {
  const handle = lineBendUnder(ctx, point);
  if (!handle || handle.insert) {
    return false;
  }

  const props = handle.line.props as LineProps;
  const bends = (props.bends ?? []).filter((_, index) => index !== handle.index);
  patch(ctx, handle.line, { props: withBends(props, bends) });

  return true;
}

// A double click with the select tool removes a polygon vertex ([UI-28c]) or a line's bend ([UI-55]), or opens a note's
// page with the caret where the drawn text was clicked ([UI-46h], [UI-46i]).
export function doubleClickToSelect(ctx: ToolContext, at: Point): void {
  if (removePolygonVertex(ctx, at) || removeLineBend(ctx, at)) {
    return;
  }

  const hit = entryUnder(ctx, at);
  const object = hit ? ctx.shown.get(hit.id) : undefined;
  const item = hit ? ctx.entryOf(hit.id) : undefined;

  if (hit?.kind === "note" && object?.kind === "note" && item?.kind === "note") {
    ctx.requestNote(hit.id, noteCaretAt(item, object, ctx.shown, at));
  }
}

async function uploaded(ctx: ToolContext, file: Blob): Promise<UploadedImage | null> {
  const upload = await ctx.upload(file);

  if ("uploaded" in upload) {
    return upload.uploaded;
  }

  ctx.refused("refusal" in upload ? upload.refusal : UPLOAD_UNANSWERED);

  return null;
}

// A dropped image is uploaded, then added with its top-left corner where it was dropped, snapped to the half-grid
// as a moved one is ([UI-5], [UI-8d], [UI-8e]). The adding action counts from the drop ([UI-75c]).
export async function placeImage(ctx: ToolContext, file: Blob, dropped: Point): Promise<void> {
  const action = ctx.beginAdding();
  const image = await uploaded(ctx, file);
  if (!image) {
    return;
  }

  const placed = newImage(newId(), dropped.x, dropped.y, image);

  place(ctx, { ...placed, ...dropPatch(placed, dropped, ctx.shown, ctx.grid()) } as NewObject, action);
}

// A pasted image is uploaded, then pasted as a copied object is, centered on `at` ([UI-5b]). The adding action counts
// from the keypress ([UI-75c]).
export async function pasteImage(ctx: ToolContext, file: Blob, at: Point): Promise<void> {
  const action = ctx.beginAdding();
  const image = await uploaded(ctx, file);
  if (!image) {
    return;
  }

  const object = newImage(newId(), 0, 0, image);
  const center = { x: object.w / 2, y: object.h / 2 };

  ctx.paste({ objects: [object], center }, at, action);
}
