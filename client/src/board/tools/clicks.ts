// What a click, a double click or a dropped file does with each tool.

import { MIN_POLYGON_POINTS, dropPatch, gridPoint, polygonVertices, reshapedPolygon, wallSnap } from "../../domain/geometry";
import { createPreview, newFeature, newImage, newNote, newPolygon, styleChange, styleOf } from "../../domain/model";
import { newId, uploadImage } from "../../domain/sync";
import type { NewObject, Point, UploadedImage } from "../../domain/wire";
import { HANDLE_REACH } from "../../render/pick";
import type { BoardStore, Tool } from "../../state/board.svelte";
import { entryUnder, polygonHandleUnder, resizeHandleUnder } from "./handles";
import { polygonClick } from "./polygon";

function selectAt(store: BoardStore, point: Point, extend: boolean): boolean {
  const hit = entryUnder(store, point);

  if (!hit) {
    if (!extend) {
      store.selection = [];
    }
  } else if (!extend) {
    store.selection = [hit.id];
  } else if (!store.selection.includes(hit.id)) {
    store.selection = [...store.selection, hit.id];
  }

  return hit !== undefined;
}

function selectWithTool(store: BoardStore, point: Point, extend: boolean): void {
  if (selectAt(store, point, extend)) {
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
  store.submitPreviewed({ type: "add", object }, preview);
}

// With the room or shape tool, a click on empty board starts a polygon and each later click adds a vertex,
// snapped, wherever it lands ([UI-27], [UI-27c]); a click on the first vertex finishes it ([UI-27b]). A click
// on an object while none is being drawn selects it ([UI-24c]).
function clickPolygonTool(store: BoardStore, kind: "room" | "shape", clicked: Point, shift: boolean): void {
  const drawing = store.drawing;

  if (!drawing && entryUnder(store, clicked)) {
    selectWithTool(store, clicked, shift);
    return;
  }

  const step = polygonClick(drawing?.vertices ?? [], clicked, HANDLE_REACH / store.view.zoom, store.gestureGrid());

  if (step.finish) {
    finishPolygon(store);
  } else {
    store.drawing = { kind: drawing?.kind ?? kind, vertices: step.vertices };
  }
}

// The polygon being drawn becomes one `add`, parented like any room or shape; fewer than three vertices add
// nothing ([UI-27b]).
export function finishPolygon(store: BoardStore): void {
  const drawing = store.drawing;
  if (!drawing) {
    return;
  }

  store.drawing = null;

  const polygon = newPolygon(drawing.kind, newId(), drawing.vertices);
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
  store.openNote(placed.id);
}

function placeFeatureOrSelect(store: BoardStore, clicked: Point, shift: boolean): void {
  if (entryUnder(store, clicked)?.kind === "feature") {
    selectWithTool(store, clicked, shift);
    return;
  }

  const grid = store.gestureGrid();
  const wall = wallSnap(clicked, store.shown, grid);
  const center = wall?.point ?? gridPoint(clicked, grid);
  const feature = newFeature(newId(), center, store.model.meta.grid_period);

  place(store, { ...feature, ...dropPatch(feature, { x: feature.x, y: feature.y }, store.shown, 0, wall?.room ?? null) } as NewObject);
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
    case "shape":
      clickPolygonTool(store, tool, clicked, shift);
      break;
    case "line":
      selectWithTool(store, clicked, shift);
      break;
    case "note":
      placeNoteOrSelect(store, clicked, shift);
      break;
    case "feature":
      placeFeatureOrSelect(store, clicked, shift);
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
    store.submitPatch(handle.object.id, values);
  }

  return true;
}

// A double click finishes the polygon being drawn ([UI-27b]); with the select tool it removes a polygon vertex
// ([UI-28c]) or reopens a note for editing ([UI-4b]).
export function doubleClick(store: BoardStore, point: Point): void {
  if (store.drawing) {
    finishPolygon(store);
    return;
  }

  if (store.tool !== "select" || removePolygonVertex(store, point)) {
    return;
  }

  const hit = entryUnder(store, point);
  if (hit?.kind === "note") {
    store.openNote(hit.id);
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

// A dropped image is uploaded, then added where it was dropped ([UI-5]); the image tool, if it dropped it, is done.
export async function placeImage(store: BoardStore, file: File, dropped: Point): Promise<void> {
  const droppedTool = store.tool;
  const at = gridPoint(dropped, store.gestureGrid());
  const image = await uploaded(store, file);
  if (!image) {
    return;
  }

  const placed = newImage(newId(), at.x, at.y, image);

  place(store, { ...placed, ...dropPatch(placed, at, store.shown) } as NewObject);

  if (droppedTool === "image" && store.tool === "image") {
    store.returnToSelect();
  }
}
