// What a click, a double click or a dropped file does with each tool.

import { MIN_POLYGON_POINTS, dropPatch, gridPoint, polygonVertices, reshapedPolygon, snapPeriod, wallSnap } from "../../domain/geometry";
import { createPreview, newPoi, newImage, newNote, newPolygon, poiShapeOf, styleChange, styleOf } from "../../domain/model";
import type { BoxKind } from "../../domain/model";
import { newId, uploadImage } from "../../domain/sync";
import type { NewObject, Point, UploadedImage } from "../../domain/wire";
import type { RenderItem } from "../../render/layout";
import { noteCaretAt } from "../../render/note-caret";
import { HANDLE_REACH } from "../../render/pick";
import type { BoardStore, PointerAt, Tool } from "../../state/board.svelte";
import { entryUnder, polygonHandleUnder, resizeHandleUnder } from "./handles";
import { polygonClick } from "./polygon";

// A click selects the object it hits, or nothing; with Shift held it adds the object to the selection or removes it
// ([UI-7], [UI-7d]).
function selectAt(store: BoardStore, point: Point, shift: boolean): boolean {
  const hit = entryUnder(store, point);

  if (!hit) {
    if (!shift) {
      store.selection = [];
    }
  } else if (!shift) {
    store.selection = [hit.id];
  } else if (store.selection.includes(hit.id)) {
    store.selection = store.selection.filter((id) => id !== hit.id);
  } else {
    store.selection = [...store.selection, hit.id];
  }

  return hit !== undefined;
}

function selectWithTool(store: BoardStore, point: Point, shift: boolean): void {
  if (selectAt(store, point, shift)) {
    store.returnToSelect();
  }
}

function clickToSelect(store: BoardStore, point: Point, shift: boolean): void {
  if (!resizeHandleUnder(store, point) && !polygonHandleUnder(store, point)) {
    selectAt(store, point, shift);
  }
}

function place(store: BoardStore, object: NewObject): void {
  const preview = createPreview();

  preview.adds.set(object.id, object);
  store.submitPreviewed([{ type: "add", object }], preview);
}

// A polygon is drawn one click at a time: a click that does not select starts one and each later click adds a vertex,
// snapped as the kind snaps, wherever it lands ([UI-27], [UI-27c], [UI-8c]); a click on the first vertex finishes it
// ([UI-27b]). While none is being drawn, a click on an object that `selects` selects it ([UI-24c], [UI-26b]).
function clickPolygonTool(store: BoardStore, kind: BoxKind, clicked: Point, shift: boolean, selects: (entry: RenderItem) => boolean): void {
  const drawing = store.drawing;
  const hit = drawing ? undefined : entryUnder(store, clicked);

  if (hit && selects(hit)) {
    selectWithTool(store, clicked, shift);
    return;
  }

  const step = polygonClick(drawing?.vertices ?? [], clicked, HANDLE_REACH / store.view.zoom, snapPeriod(kind, store.gestureGrid()));

  if (step.finish) {
    finishPolygon(store);
  } else {
    store.drawing = { kind: drawing?.kind ?? kind, vertices: step.vertices };
  }
}

// The polygon being drawn becomes one `add`, parented like any room or POI; fewer than three vertices add
// nothing ([UI-27b]).
export function finishPolygon(store: BoardStore): void {
  const drawing = store.drawing;
  if (!drawing) {
    return;
  }

  store.drawing = null;

  const polygon = newPolygon(drawing.kind, newId(), drawing.vertices, store.toolStyle());
  if (!polygon) {
    return;
  }

  place(store, { ...polygon, ...dropPatch(polygon, { x: polygon.x, y: polygon.y }, store.shown) } as NewObject);
  store.returnToSelect();
}

function placeNoteOrSelect(store: BoardStore, clicked: Point, shift: boolean): void {
  if (entryUnder(store, clicked)?.kind === "note") {
    selectWithTool(store, clicked, shift);
    return;
  }

  const at = gridPoint(clicked, store.gestureGrid());
  const note = newNote(newId(), at.x, at.y);
  const placed = { ...note, ...dropPatch(note, at, store.shown) } as NewObject;

  place(store, placed);
  store.returnToSelect();
  store.focusNoteText(placed.id);
}

const isPoi = (entry: RenderItem): boolean => entry.kind === "poi";

// With the POI tool, a click on a POI selects it; anywhere else it places a POI, or set to `polygon`, draws one
// ([UI-26b]).
function clickPoiTool(store: BoardStore, clicked: Point, shift: boolean): void {
  if (store.drawing || poiShapeOf(store.toolStyle()) === "poly") {
    clickPolygonTool(store, "poi", clicked, shift, isPoi);
  } else {
    placePoiOrSelect(store, clicked, shift);
  }
}

// A `point` or `rect` POI lands on a room's wall within reach, or else on the half-grid ([UI-26], [UI-26c], [UI-26h]).
function placePoiOrSelect(store: BoardStore, clicked: Point, shift: boolean): void {
  const hit = entryUnder(store, clicked);
  if (hit && isPoi(hit)) {
    selectWithTool(store, clicked, shift);
    return;
  }

  const grid = store.gestureGrid();
  const wall = wallSnap(clicked, store.shown, grid);
  const center = wall?.point ?? gridPoint(clicked, snapPeriod("poi", grid));
  const poi = newPoi(newId(), center, store.model.meta.grid_period, store.toolStyle());

  place(store, { ...poi, ...dropPatch(poi, { x: poi.x, y: poi.y }, store.shown, 0, wall?.room ?? null) } as NewObject);
  store.returnToSelect();
}

// The first click picks up the clicked object's style; each later one applies it as one `update` ([UI-23]).
function paintOrPickUp(store: BoardStore, clicked: Point): void {
  const hit = entryUnder(store, clicked);
  const object = hit && store.shown.get(hit.id);
  if (!object) {
    return;
  }

  if (!store.brushStyle) {
    store.brushStyle = styleOf(object);
    return;
  }

  const change = styleChange(object, store.brushStyle);
  if (Object.keys(change).length > 0) {
    store.commitProps(object.id, change);
  }
}

export function clickWithTool(store: BoardStore, tool: Tool, clicked: Point, shift: boolean): void {
  switch (tool) {
    case "select":
      clickToSelect(store, clicked, shift);
      break;
    case "room":
      clickPolygonTool(store, "room", clicked, shift, () => true);
      break;
    case "line":
      selectWithTool(store, clicked, shift);
      break;
    case "note":
      placeNoteOrSelect(store, clicked, shift);
      break;
    case "poi":
      clickPoiTool(store, clicked, shift);
      break;
    case "paintbrush":
      paintOrPickUp(store, clicked);
      break;
  }
}

// Double-clicking a vertex handle of the selected polygon removes that vertex, keeping at least three ([UI-28c]).
function removePolygonVertex(store: BoardStore, point: Point): boolean {
  const handle = polygonHandleUnder(store, point);
  if (!handle || handle.edge) {
    return false;
  }

  const vertices = polygonVertices(handle.object, store.shown);
  const values = vertices.length > MIN_POLYGON_POINTS ? reshapedPolygon(handle.object, vertices.filter((_, index) => index !== handle.index), store.shown) : null;

  if (values) {
    store.submitPatch(handle.object, values);
  }

  return true;
}

// A double click finishes the polygon being drawn ([UI-27b]); with the select tool it removes a polygon vertex
// ([UI-28c]) or opens a note's page with the caret where the drawn text was clicked ([UI-46h], [UI-46i]).
export function doubleClick(store: BoardStore, at: PointerAt): void {
  if (store.drawing) {
    finishPolygon(store);
  } else if (store.tool === "select") {
    if (!removePolygonVertex(store, at.world)) {
      const hit = entryUnder(store, at.world);
      const object = hit ? store.shown.get(hit.id) : undefined;
      const item = store.renderList.find((entry) => entry.id === hit?.id);

      if (hit?.kind === "note" && object?.kind === "note" && item?.kind === "note") {
        store.focusNoteText(hit.id, noteCaretAt(item, object, store.shown, at.world));
      }
    }
  }
}

async function uploaded(store: BoardStore, file: File): Promise<UploadedImage | null> {
  const upload = await uploadImage(`${store.chamberPath}/img`, file);

  if ("uploaded" in upload) {
    return upload.uploaded;
  }

  if ("refusal" in upload) {
    store.refused(upload.refusal);
  } else {
    store.connectionLost();
  }

  return null;
}

// A dropped image is uploaded, then added where it was dropped, snapped to the half-grid ([UI-5], [UI-8d]).
export async function placeImage(store: BoardStore, file: File, dropped: Point): Promise<void> {
  const at = gridPoint(dropped, snapPeriod("image", store.gestureGrid()));
  const image = await uploaded(store, file);
  if (!image) {
    return;
  }

  const placed = newImage(newId(), at.x, at.y, image);

  place(store, { ...placed, ...dropPatch(placed, at, store.shown) } as NewObject);
}

// A pasted image is uploaded, then pasted as a copied object is, centered on `at` ([UI-5b]).
export async function pasteImage(store: BoardStore, file: File, at: Point): Promise<void> {
  const image = await uploaded(store, file);
  if (!image) {
    return;
  }

  const object = newImage(newId(), 0, 0, image);
  const center = { x: object.w / 2, y: object.h / 2 };

  store.paste({ objects: [object], center }, store.chamberPath, at);
}
