// The gestures a press on the board starts, from the press to the release.

import { dragPosition, dropPatch, gridPoint, gridResizePatch, polygonVertices, reshapedPolygon, resizePatch, snapPeriod, worldAnchor } from "../../domain/geometry";
import type { Size } from "../../domain/geometry";
import { lineEndAt, newLine, sameLineEnd } from "../../domain/lines";
import { createPreview, gesturePatch, hasArea, newBox, pendingPlacement, poiShapeOf, reframed } from "../../domain/model";
import type { BoxKind } from "../../domain/model";
import { panBy } from "../../domain/view";
import { newId } from "../../domain/sync";
import type { BoardObject, LabelOffset, LineProps, NewObject, ObjectPatch, OutlineProps, PatchField, Point } from "../../domain/wire";
import { updateOf } from "../../domain/wire";
import { HANDLE_REACH } from "../../render/pick";
import type { BoardStore, Gesture, PointerAt, Tool } from "../../state/board.svelte";
import { entryUnder, labelEntryUnder, lineEndUnder, polygonHandleUnder, resizeHandleUnder, selectedLabelUnder } from "./handles";

type ValuesAt = (basis: BoardObject, carried: Point) => ObjectPatch;

export function panGesture(store: BoardStore, at: PointerAt): Gesture {
  let last = at.client;

  return {
    move(moved) {
      store.changeView((view) => panBy(view, moved.client.x - last.x, moved.client.y - last.y));
      last = moved.client;
    },

    release: () => [],
  };
}

// The gesture that edits `object` by carrying one of its points as far as the pointer has travelled since
// the press. `valuesAt` gives the object's values with the point carried somewhere, snapping it if it snaps;
// `releasedAt` those it is left with there, when they differ. `carries` are the fields it changes. Every such
// gesture follows the same rules:
// - It starts from what is shown, so one begun while an earlier op is pending builds on that op's preview.
// - A point the pointer brings back to where it started is no edit, whatever the values would be, snapped or
//   not ([SYNC-8b]): nothing is previewed and nothing sent. A point that travelled and snaps back to where it
//   was gives values identical to the object's, so that is none either.
// - Otherwise the preview is the patch a release would send ([gesturePatch]): what the gesture changed,
//   and the placement its own pending ops had given the object at the press. What another member
//   changes meanwhile shows through and is left alone, unless the gesture changes that field too.
// - The carried point stays under the pointer: if the object is reparented or its parent moves meanwhile,
//   the values are worked out against the frame it has by then ([reframed]).
// - What it reads but neither carries nor holds, such as the size a move picks the drop-parent by, is the
//   object as shown by then.
function editGesture(store: BoardStore, pressed: Point, object: BoardObject, point: Point, carries: readonly PatchField[], valuesAt: ValuesAt, releasedAt: ValuesAt = valuesAt): Gesture {
  const held = pendingPlacement(object, store.model.objects.get(object.id));
  const pressAnchor = worldAnchor({ parent: object.parent, x: 0, y: 0 }, store.shown);
  const preview = createPreview();
  let carried = point;

  const travelled = (): boolean => carried.x !== point.x || carried.y !== point.y;

  function patchFrom(valuesOf: ValuesAt): ObjectPatch {
    if (!travelled()) {
      return {};
    }

    const shown = store.shown.get(object.id) ?? object;
    const parent = held.includes("parent") ? object.parent : shown.parent;
    const fields = object as unknown as Record<string, unknown>;
    const ownFields = Object.fromEntries(["parent", ...carries, ...held].map((field) => [field, fields[field]]));
    const basis = reframed({ ...shown, ...ownFields } as BoardObject, pressAnchor, parent, store.shown);

    return gesturePatch(basis, valuesOf(basis, carried), held);
  }

  function show(patch: ObjectPatch): void {
    if (Object.keys(patch).length > 0) {
      preview.patches.set(object.id, patch);
    } else {
      preview.patches.delete(object.id);
    }
  }

  return {
    preview,

    reshow: () => show(patchFrom(valuesAt)),

    move(moved) {
      carried = { x: point.x + (moved.world.x - pressed.x), y: point.y + (moved.world.y - pressed.y) };
      show(patchFrom(valuesAt));

      if (travelled()) {
        store.selection = [object.id];
      }
    },

    release() {
      const patch = patchFrom(releasedAt);
      show(patch);

      return Object.keys(patch).length > 0 ? [updateOf(object, patch)] : [];
    },
  };
}

// Dragging an end of the selected line attaches it to the object it is released over or near, or leaves it Free
// where it is dropped ([LINE-5], [LINE-5b], [LINE-5c]).
function lineEndGesture(store: BoardStore, pressed: Point): Gesture | null {
  const end = lineEndUnder(store, pressed);
  if (!end) {
    return null;
  }

  const grid = store.gestureGrid();
  const reach = store.model.meta.grid_period;
  const grab = { x: pressed.x - end.at.x, y: pressed.y - end.at.y };

  function draggedTo(basis: BoardObject, carried: Point): ObjectPatch {
    const props = basis.props as LineProps;
    const pointer = { x: carried.x + grab.x, y: carried.y + grab.y };
    const moved = lineEndAt(basis, pointer, carried, store.shown, reach, grid, store.dotRadius());

    if (sameLineEnd(moved, props.points[end!.index])) {
      return { props };
    }

    return { props: { ...props, points: props.points.map((each, index) => (index === end!.index ? moved : each)) } };
  }

  return editGesture(store, pressed, end.line, end.at, ["props"], draggedTo);
}

// Dragging a vertex handle of the selected polygon moves that vertex, and dragging an edge handle inserts one
// there and moves it, snapped as its kind snaps; the box is refitted to the vertices ([UI-28], [UI-28b], [UI-8c]).
function polygonGesture(store: BoardStore, pressed: Point): Gesture | null {
  const handle = polygonHandleUnder(store, pressed);
  if (!handle) {
    return null;
  }

  const grid = snapPeriod(handle.object.kind, store.gestureGrid());
  const { index, edge } = handle;

  function reshaped(basis: BoardObject, carried: Point): ObjectPatch {
    const vertices = polygonVertices(basis, store.shown);
    const at = gridPoint(carried, grid);
    const unchanged = { props: basis.props };
    const vertex = vertices[index];

    if (!vertex || (!edge && at.x === vertex.x && at.y === vertex.y)) {
      return unchanged;
    }

    const moved = edge ? [...vertices.slice(0, index + 1), at, ...vertices.slice(index + 1)] : vertices.map((each, position) => (position === index ? at : each));

    return reshapedPolygon(basis, moved, store.shown) ?? unchanged;
  }

  return editGesture(store, pressed, handle.object, handle.at, ["x", "y", "w", "h", "props"], reshaped);
}

// Dragging the label of the one selected object moves only the label, adding to its offset and never snapped
// ([UI-30], [UI-30c]).
function labelGesture(store: BoardStore, pressed: Point): Gesture | null {
  const label = selectedLabelUnder(store, pressed);
  if (!label) {
    return null;
  }

  const { at } = label;

  function draggedTo(basis: BoardObject, carried: Point): ObjectPatch {
    const props = basis.props as OutlineProps;
    const offset: LabelOffset = props.label_at ?? { dx: 0, dy: 0 };

    return { props: { ...props, label_at: { dx: offset.dx + carried.x - at.x, dy: offset.dy + carried.y - at.y } } };
  }

  return editGesture(store, pressed, label.object, at, ["props"], draggedTo);
}

// An unselected object is moved by its label as by its body, whichever is drawn later ([UI-30b]).
function moveGesture(store: BoardStore, pressed: Point): Gesture | null {
  const body = entryUnder(store, pressed);
  const label = labelEntryUnder(store, pressed);
  const top = label && (!body || store.renderList.indexOf(label) > store.renderList.indexOf(body)) ? label : body;
  const object = top && store.shown.get(top.id);
  if (!object) {
    return null;
  }

  const grid = store.gestureGrid();
  const movedTo = (basis: BoardObject, anchor: Point): ObjectPatch => dragPosition(basis, anchor, store.shown, grid);
  const droppedAt = (basis: BoardObject, anchor: Point): ObjectPatch => dropPatch(basis, anchor, store.shown, grid);

  return editGesture(store, pressed, object, worldAnchor(object, store.shown), ["x", "y"], movedTo, droppedAt);
}

// Dragging a corner of the one selected object resizes it, snapped as its kind snaps ([UI-8b], [UI-8c]); the
// opposite corner stays put.
function resizeGesture(store: BoardStore, pressed: Point): Gesture | null {
  const handle = resizeHandleUnder(store, pressed);
  if (!handle) {
    return null;
  }

  const { object, corner, at } = handle;
  const reach = (2 * HANDLE_REACH) / store.view.zoom;
  const smallest: Size = { w: Math.min(reach, object.w), h: Math.min(reach, object.h) };
  const grid = snapPeriod(object.kind, store.gestureGrid());

  function resizedTo(basis: BoardObject, to: Point): ObjectPatch {
    if (grid > 0) {
      return gridResizePatch(basis, corner, at, to, smallest, grid, worldAnchor({ parent: basis.parent, x: 0, y: 0 }, store.shown));
    }

    return resizePatch(basis, corner, { x: to.x - at.x, y: to.y - at.y }, smallest);
  }

  const gesture = editGesture(store, pressed, object, at, ["x", "y", "w", "h"], resizedTo);

  return object.kind === "room" || object.kind === "poi" ? { ...gesture, sizedId: object.id } : gesture;
}

function boxGesture(store: BoardStore, kind: BoxKind, pressed: Point): Gesture {
  const id = newId();
  const grid = snapPeriod(kind, store.gestureGrid());
  const corner = gridPoint(pressed, grid);
  const preview = createPreview();
  let box: NewObject = newBox(kind, id, corner, corner, store.toolStyle());

  return {
    preview,
    sizedId: id,

    move(moved) {
      box = newBox(kind, id, corner, gridPoint(moved.world, grid), store.toolStyle());

      if (hasArea(box)) {
        preview.adds.set(id, box);
      } else {
        preview.adds.delete(id);
      }
    },

    release() {
      if (!hasArea(box)) {
        return [];
      }

      const placed = { ...box, ...dropPatch(box, { x: box.x, y: box.y }, store.shown) } as NewObject;
      preview.adds.set(id, placed);

      return [{ type: "add", object: placed }];
    },
  };
}

// Dragging with the line tool draws an elbow line from the press to the release, each end attached or Free as a
// dragged end would be ([UI-16]); a click without a drag draws nothing ([UI-24e]).
function lineGesture(store: BoardStore, pressed: Point): Gesture {
  const id = newId();
  const grid = store.gestureGrid();
  const reach = store.model.meta.grid_period;
  const preview = createPreview();
  let line: NewObject | null = null;

  return {
    preview,

    move(moved) {
      line = newLine(id, pressed, moved.world, store.shown, reach, grid, store.toolStyle(), store.dotRadius());

      if (line) {
        preview.adds.set(id, line);
      } else {
        preview.adds.delete(id);
      }
    },

    release: () => (line ? [{ type: "add", object: line }] : []),
  };
}

// The gesture a left press starts with a tool, if any.
export function toolGesture(store: BoardStore, tool: Tool, at: PointerAt): Gesture | null {
  const pressed = at.world;

  switch (tool) {
    case "select":
      return polygonGesture(store, pressed) ?? resizeGesture(store, pressed) ?? lineEndGesture(store, pressed) ?? labelGesture(store, pressed) ?? moveGesture(store, pressed);
    case "pan":
      return panGesture(store, at);
    case "line":
      return lineGesture(store, pressed);
    case "room":
      return boxGesture(store, "room", pressed);
    case "poi":
      return poiShapeOf(store.toolStyle()) === "point" ? null : boxGesture(store, "poi", pressed);
    default:
      return null;
  }
}
