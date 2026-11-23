// What a click, a double click or a dropped file does with each tool.

import { MIN_POLYGON_POINTS, dropPatch, gridPoint, polygonVertices, reshapedPolygon, snapPeriod, wallSnap } from "../../domain/geometry";
import { withBends } from "../../domain/lines";
import { createPreview, newClickedRoom, newPoi, newImage, newNote, newPolygon, poiShapeOf, roomShapeOf } from "../../domain/model";
import type { BoxKind } from "../../domain/model";
import { newId, uploadImage } from "../../domain/sync";
import { viewScale } from "../../domain/view";
import type { LineProps, NewObject, Point, UploadedImage } from "../../domain/wire";
import type { RenderItem } from "../../render/layout";
import { noteCaretAt } from "../../render/note-caret";
import { HANDLE_REACH } from "../../render/pick";
import type { Chamber, PointerAt, Tool } from "../../state/chamber.svelte";
import { entryUnder, lineBendUnder, polygonHandleUnder, resizeHandleUnder } from "./handles";
import { polygonClick } from "./polygon";

// A click selects the object it hits, or nothing; with Shift held it adds the object to the selection or removes it
// ([UI-7], [UI-7d]).
function selectAt(chamber: Chamber, point: Point, shift: boolean): boolean {
  const hit = entryUnder(chamber, point);

  if (!hit) {
    if (!shift) {
      chamber.selection = [];
    }
  } else if (!shift) {
    chamber.selection = [hit.id];
  } else if (chamber.selection.includes(hit.id)) {
    chamber.selection = chamber.selection.filter((id) => id !== hit.id);
  } else {
    chamber.selection = [...chamber.selection, hit.id];
  }

  return hit !== undefined;
}

function selectWithTool(chamber: Chamber, point: Point, shift: boolean): void {
  if (selectAt(chamber, point, shift)) {
    chamber.returnToSelect();
  }
}

function clickToSelect(chamber: Chamber, point: Point, shift: boolean): void {
  if (!resizeHandleUnder(chamber, point) && !polygonHandleUnder(chamber, point)) {
    selectAt(chamber, point, shift);
  }
}

function place(chamber: Chamber, object: NewObject): void {
  const preview = createPreview();

  preview.adds.set(object.id, object);
  chamber.submitPreviewed([{ type: "add", object }], preview);
}

// A polygon is drawn one click at a time: a click that does not select starts one and each later click adds a vertex,
// snapped as the kind snaps, wherever it lands ([UI-27], [UI-27c], [UI-8c]); a click on the first vertex finishes it
// ([UI-27b]). While none is being drawn, a click on an object that `selects` selects it ([UI-24c], [UI-26b]).
function clickPolygonTool(chamber: Chamber, kind: BoxKind, clicked: Point, shift: boolean, selects: (entry: RenderItem) => boolean): void {
  const drawing = chamber.drawing;
  const hit = drawing ? undefined : entryUnder(chamber, clicked);

  if (hit && selects(hit)) {
    selectWithTool(chamber, clicked, shift);
    return;
  }

  const step = polygonClick(drawing?.vertices ?? [], clicked, HANDLE_REACH / viewScale(chamber.view), snapPeriod(kind, chamber.gestureGrid()));

  if (step.finish) {
    finishPolygon(chamber);
  } else {
    chamber.drawing = { kind: drawing?.kind ?? kind, vertices: step.vertices };
  }
}

// The polygon being drawn becomes one `add`, parented like any room or POI; fewer than three vertices add
// nothing ([UI-27b]).
export function finishPolygon(chamber: Chamber): void {
  const drawing = chamber.drawing;
  if (!drawing) {
    return;
  }

  chamber.drawing = null;

  const polygon = newPolygon(drawing.kind, newId(), drawing.vertices, chamber.toolStyle());
  if (!polygon) {
    return;
  }

  place(chamber, { ...polygon, ...dropPatch(polygon, { x: polygon.x, y: polygon.y }, chamber.shown) } as NewObject);
  chamber.returnToSelect();
}

function placeNoteOrSelect(chamber: Chamber, clicked: Point, shift: boolean): void {
  if (entryUnder(chamber, clicked)?.kind === "note") {
    selectWithTool(chamber, clicked, shift);
    return;
  }

  const at = gridPoint(clicked, chamber.gestureGrid());
  const note = newNote(newId(), at.x, at.y);
  const placed = { ...note, ...dropPatch(note, at, chamber.shown) } as NewObject;

  place(chamber, placed);
  chamber.returnToSelect();
  chamber.focusNoteText(placed.id);
}

const isPoi = (entry: RenderItem): boolean => entry.kind === "poi";

// With the POI tool, a click on a POI selects it; anywhere else it places a POI, or set to `polygon`, draws one
// ([UI-26b]).
function clickPoiTool(chamber: Chamber, clicked: Point, shift: boolean): void {
  if (chamber.drawing || poiShapeOf(chamber.toolStyle()) === "poly") {
    clickPolygonTool(chamber, "poi", clicked, shift, isPoi);
  } else {
    placePoiOrSelect(chamber, clicked, shift);
  }
}

// A `point` or `rect` POI lands on a room's wall within reach, or else on the half-grid ([UI-26], [UI-26c], [UI-26h]).
function placePoiOrSelect(chamber: Chamber, clicked: Point, shift: boolean): void {
  const hit = entryUnder(chamber, clicked);
  if (hit && isPoi(hit)) {
    selectWithTool(chamber, clicked, shift);
    return;
  }

  const grid = chamber.gestureGrid();
  const wall = wallSnap(clicked, chamber.shown, grid);
  const center = wall?.point ?? gridPoint(clicked, snapPeriod("poi", grid));
  const poi = newPoi(newId(), center, chamber.toolStyle());

  place(chamber, { ...poi, ...dropPatch(poi, { x: poi.x, y: poi.y }, chamber.shown, 0, wall?.room ?? null) } as NewObject);
  chamber.returnToSelect();
}

// With the room tool, a click on an object selects it ([UI-24c]); on empty board it places a room of the tool's size
// centered on the click ([UI-60]), or set to `polygon`, starts one ([UI-27]).
function clickRoomTool(chamber: Chamber, clicked: Point, shift: boolean): void {
  if (chamber.drawing || roomShapeOf(chamber.toolStyle()) === "poly") {
    clickPolygonTool(chamber, "room", clicked, shift, () => true);
    return;
  }

  if (entryUnder(chamber, clicked)) {
    selectWithTool(chamber, clicked, shift);
    return;
  }

  const room = newClickedRoom(newId(), clicked, chamber.gestureGrid(), chamber.toolStyle());

  place(chamber, { ...room, ...dropPatch(room, { x: room.x, y: room.y }, chamber.shown) } as NewObject);
  chamber.returnToSelect();
}

export function clickWithTool(chamber: Chamber, tool: Tool, clicked: Point, shift: boolean): void {
  switch (tool) {
    case "select":
      clickToSelect(chamber, clicked, shift);
      break;
    case "room":
      clickRoomTool(chamber, clicked, shift);
      break;
    case "line":
      selectWithTool(chamber, clicked, shift);
      break;
    case "note":
      placeNoteOrSelect(chamber, clicked, shift);
      break;
    case "poi":
      clickPoiTool(chamber, clicked, shift);
      break;
  }
}

// Double-clicking a vertex handle of the selected polygon removes that vertex, keeping at least three ([UI-28c]).
function removePolygonVertex(chamber: Chamber, point: Point): boolean {
  const handle = polygonHandleUnder(chamber, point);
  if (!handle || handle.edge) {
    return false;
  }

  const vertices = polygonVertices(handle.object, chamber.shown);
  const values = vertices.length > MIN_POLYGON_POINTS ? reshapedPolygon(handle.object, vertices.filter((_, index) => index !== handle.index), chamber.shown) : null;

  if (values) {
    chamber.submitPatch(handle.object, values);
  }

  return true;
}

// Double-clicking a bend handle of the selected line removes that bend ([UI-55]).
function removeLineBend(chamber: Chamber, point: Point): boolean {
  const handle = lineBendUnder(chamber, point);
  if (!handle || handle.insert) {
    return false;
  }

  const props = handle.line.props as LineProps;
  const bends = (props.bends ?? []).filter((_, index) => index !== handle.index);
  chamber.submitPatch(handle.line, { props: withBends(props, bends) });

  return true;
}

// A double click finishes the polygon being drawn ([UI-27b]); with the select tool it removes a polygon vertex
// ([UI-28c]) or opens a note's page with the caret where the drawn text was clicked ([UI-46h], [UI-46i]).
export function doubleClick(chamber: Chamber, at: PointerAt): void {
  if (chamber.drawing) {
    finishPolygon(chamber);
  } else if (chamber.tool === "select") {
    if (!removePolygonVertex(chamber, at.world) && !removeLineBend(chamber, at.world)) {
      const hit = entryUnder(chamber, at.world);
      const object = hit ? chamber.shown.get(hit.id) : undefined;
      const item = chamber.renderList.find((entry) => entry.id === hit?.id);

      if (hit?.kind === "note" && object?.kind === "note" && item?.kind === "note") {
        chamber.focusNoteText(hit.id, noteCaretAt(item, object, chamber.shown, at.world));
      }
    }
  }
}

async function uploaded(chamber: Chamber, file: File): Promise<UploadedImage | null> {
  const upload = await uploadImage(`${chamber.chamberPath}/img`, file);

  if ("uploaded" in upload) {
    return upload.uploaded;
  }

  if ("refusal" in upload) {
    chamber.refused(upload.refusal);
  } else {
    chamber.connectionLost();
  }

  return null;
}

// A dropped image is uploaded, then added with its top-left corner where it was dropped, snapped to the half-grid
// as a moved one is ([UI-5], [UI-8d], [UI-8e]).
export async function placeImage(chamber: Chamber, file: File, dropped: Point): Promise<void> {
  const image = await uploaded(chamber, file);
  if (!image) {
    return;
  }

  const placed = newImage(newId(), dropped.x, dropped.y, image);

  place(chamber, { ...placed, ...dropPatch(placed, dropped, chamber.shown, chamber.gestureGrid()) } as NewObject);
}

// A pasted image is uploaded, then pasted as a copied object is, centered on `at` ([UI-5b]).
export async function pasteImage(chamber: Chamber, file: File, at: Point): Promise<void> {
  const image = await uploaded(chamber, file);
  if (!image) {
    return;
  }

  const object = newImage(newId(), 0, 0, image);
  const center = { x: object.w / 2, y: object.h / 2 };

  chamber.paste({ objects: [object], center }, chamber.chamberPath, at);
}
