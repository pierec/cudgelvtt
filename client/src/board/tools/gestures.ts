// The gestures a press on the board starts, from the press to the release.

import { aspectResizePatch, dragPosition, dropPatch, gridPoint, gridResizePatch, polygonVertices, reshapedPolygon, resizePatch, snapPeriod, worldAnchor } from "../../domain/geometry";
import type { Objects, Size } from "../../domain/geometry";
import { groupDragPatches, groupDropPatches, groupMovers, groupOffset } from "../../domain/group";
import { ATTACH_REACH, bendAt, lineEndAt, lineParentPatch, newLine, sameLineEnd, withBends } from "../../domain/lines";
import { objectsInside } from "../../domain/marquee";
import { createPreview, gesturePatch, hasArea, newBox, pendingPlacement, poiShapeOf, reframed } from "../../domain/model";
import type { BoxKind } from "../../domain/model";
import { panBy, viewScale } from "../../domain/view";
import { newId } from "../../domain/sync";
import type { BoardObject, ImageProps, LabelOffset, LineObject, LineProps, NewObject, ObjectPatch, OutlineProps, PatchField, Point, UpdateOpDraft } from "../../domain/wire";
import { updateOf } from "../../domain/wire";
import { HANDLE_REACH } from "../../render/pick";
import type { Chamber, Gesture, PointerAt, Tool } from "../../state/chamber.svelte";
import { entryUnder, labelEntryUnder, lineBendUnder, lineEndUnder, polygonHandleUnder, resizeHandleUnder, selectedLabelUnder } from "./handles";

// How far, in CSS pixels, a drawn stroke may stray from the line it comes down to.
const STROKE_TOLERANCE = 8;

type ValuesAt = (basis: BoardObject, carried: Point) => ObjectPatch;

export function panGesture(chamber: Chamber, at: PointerAt): Gesture {
  let last = at.client;

  return {
    move(moved) {
      chamber.board.changeView((view) => panBy(view, moved.client.x - last.x, moved.client.y - last.y));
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
function editGesture(chamber: Chamber, pressed: Point, object: BoardObject, point: Point, carries: readonly PatchField[], valuesAt: ValuesAt, releasedAt: ValuesAt = valuesAt): Gesture {
  const held = pendingPlacement(object, chamber.sync.model.objects.get(object.id));
  const pressAnchor = worldAnchor({ parent: object.parent, x: 0, y: 0 }, chamber.board.shown);
  const preview = createPreview();
  let carried = point;

  const travelled = (): boolean => carried.x !== point.x || carried.y !== point.y;

  function patchFrom(valuesOf: ValuesAt): ObjectPatch {
    if (!travelled()) {
      return {};
    }

    const shown = chamber.board.shown.get(object.id) ?? object;
    const parent = held.includes("parent") ? object.parent : shown.parent;
    const fields = object as unknown as Record<string, unknown>;
    const ownFields = Object.fromEntries(["parent", ...carries, ...held].map((field) => [field, fields[field]]));
    const basis = reframed({ ...shown, ...ownFields } as BoardObject, pressAnchor, parent, chamber.board.shown);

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
        chamber.selection.select([object.id]);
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
// where it is dropped ([LINE-5], [LINE-5b], [LINE-5c]); the release parents the line by where its ends then lie
// ([LINE-7]).
function lineEndGesture(chamber: Chamber, pressed: Point): Gesture | null {
  const end = lineEndUnder(chamber, pressed);
  if (!end) {
    return null;
  }

  const grid = chamber.gestureGrid();
  const reach = ATTACH_REACH;
  const grab = { x: pressed.x - end.at.x, y: pressed.y - end.at.y };

  function draggedTo(basis: BoardObject, carried: Point): ObjectPatch {
    const props = basis.props as LineProps;
    const pointer = { x: carried.x + grab.x, y: carried.y + grab.y };
    const moved = lineEndAt(worldAnchor(basis, chamber.board.shown), pointer, carried, chamber.board.shown, reach, grid, chamber.board.dotRadius());

    if (sameLineEnd(moved, props.points[end!.index])) {
      return { props };
    }

    return { props: { ...props, points: props.points.map((each, index) => (index === end!.index ? moved : each)) } };
  }

  function releasedAt(basis: BoardObject, carried: Point): ObjectPatch {
    const values = draggedTo(basis, carried);
    const line = { ...basis, ...values } as LineObject;

    return { ...values, ...lineParentPatch(line, chamber.board.shown) };
  }

  return editGesture(chamber, pressed, end.line, end.at, ["props"], draggedTo, releasedAt);
}

// Dragging a bend handle of the selected line moves that bend, and dragging the handle in the middle of a span
// inserts a bend there and moves it ([UI-53], [UI-54]); bends are never snapped ([UI-8b]).
function lineBendGesture(chamber: Chamber, pressed: Point): Gesture | null {
  const handle = lineBendUnder(chamber, pressed);
  if (!handle) {
    return null;
  }

  const { index, insert } = handle;

  function bentTo(basis: BoardObject, carried: Point): ObjectPatch {
    const props = basis.props as LineProps;
    const bends = props.bends ?? [];
    const bend = bendAt(worldAnchor(basis, chamber.board.shown), carried);
    const moved = insert ? [...bends.slice(0, index), bend, ...bends.slice(index)] : bends.map((each, position) => (position === index ? bend : each));

    return { props: withBends(props, moved) };
  }

  return editGesture(chamber, pressed, handle.line, handle.at, ["props"], bentTo);
}

// Dragging a vertex handle of the selected polygon moves that vertex, and dragging an edge handle inserts one
// there and moves it, snapped as its kind snaps; the box is refitted to the vertices ([UI-28], [UI-28b], [UI-8c]).
function polygonGesture(chamber: Chamber, pressed: Point): Gesture | null {
  const handle = polygonHandleUnder(chamber, pressed);
  if (!handle) {
    return null;
  }

  const grid = snapPeriod(handle.object.kind, chamber.gestureGrid());
  const { index, edge } = handle;

  function reshaped(basis: BoardObject, carried: Point): ObjectPatch {
    const vertices = polygonVertices(basis, chamber.board.shown);
    const at = gridPoint(carried, grid);
    const unchanged = { props: basis.props };
    const vertex = vertices[index];

    if (!vertex || (!edge && at.x === vertex.x && at.y === vertex.y)) {
      return unchanged;
    }

    const moved = edge ? [...vertices.slice(0, index + 1), at, ...vertices.slice(index + 1)] : vertices.map((each, position) => (position === index ? at : each));

    return reshapedPolygon(basis, moved, chamber.board.shown) ?? unchanged;
  }

  return editGesture(chamber, pressed, handle.object, handle.at, ["x", "y", "w", "h", "props"], reshaped);
}

// Dragging the label of the one selected object moves only the label, adding to its offset and never snapped
// ([UI-30], [UI-30c]).
function labelGesture(chamber: Chamber, pressed: Point): Gesture | null {
  const label = selectedLabelUnder(chamber, pressed);
  if (!label) {
    return null;
  }

  const { at } = label;

  function draggedTo(basis: BoardObject, carried: Point): ObjectPatch {
    const props = basis.props as OutlineProps;
    const offset: LabelOffset = props.label_at ?? { dx: 0, dy: 0 };

    return { props: { ...props, label_at: { dx: offset.dx + carried.x - at.x, dy: offset.dy + carried.y - at.y } } };
  }

  return editGesture(chamber, pressed, label.object, at, ["props"], draggedTo);
}

// Dragging one of several selected objects moves them all by as much as it moves, snapped as it alone would be
// ([UI-37], [UI-37c], [UI-37d]); the objects that follow others get no patch ([UI-37e]), and the rest are parented
// where they land ([UI-37f]). The patches go as one op on release ([SYNC-8], [SYNC-12]).
// The offset is fixed by the press; each object is moved from where the board, without this gesture's preview, has it
// by then, so one another member moves or reparents meanwhile still lands where the preview shows it.
function groupMoveGesture(chamber: Chamber, pressed: Point, dragged: BoardObject): Gesture {
  const grid = chamber.gestureGrid();
  const pressedOn = chamber.board.shown;
  const moverIds = groupMovers(chamber.selection.ids, pressedOn).map((object) => object.id);
  const preview = createPreview();
  let offset: Point = { x: 0, y: 0 };

  const board = (): Objects => chamber.board.boardWithout(preview);
  const moversOn = (objects: Objects): BoardObject[] => moverIds.map((id) => objects.get(id)).filter((object): object is BoardObject => object !== undefined);

  function reshow(): void {
    preview.patches = groupDragPatches(moversOn(board()), offset);
  }

  return {
    preview,
    reshow,

    move(moved) {
      offset = groupOffset(dragged, { x: moved.world.x - pressed.x, y: moved.world.y - pressed.y }, pressedOn, grid);
      reshow();
    },

    release() {
      const objects = board();
      const movers = moversOn(objects);
      const patches = groupDropPatches(movers, offset, objects);
      preview.patches = patches;

      return movers.filter((object) => patches.has(object.id)).map((object): UpdateOpDraft => updateOf(object, patches.get(object.id)!));
    },
  };
}

// An unselected object is moved by its label as by its body, whichever is drawn later ([UI-30b]). A selected one
// moves the whole selection with it ([UI-37]); an unselected one moves alone and becomes the only selection
// ([UI-37b]).
function moveGesture(chamber: Chamber, pressed: Point): Gesture | null {
  const body = entryUnder(chamber, pressed);
  const label = labelEntryUnder(chamber, pressed);
  const top = label && (!body || chamber.board.renderList.indexOf(label) > chamber.board.renderList.indexOf(body)) ? label : body;
  const object = top && chamber.board.shown.get(top.id);
  if (!object) {
    return null;
  }

  if (chamber.selection.ids.length > 1 && chamber.selection.ids.includes(object.id)) {
    return groupMoveGesture(chamber, pressed, object);
  }

  const grid = chamber.gestureGrid();
  const movedTo = (basis: BoardObject, anchor: Point): ObjectPatch => dragPosition(basis, anchor, chamber.board.shown, grid);
  const droppedAt = (basis: BoardObject, anchor: Point): ObjectPatch => dropPatch(basis, anchor, chamber.board.shown, grid);

  return editGesture(chamber, pressed, object, worldAnchor(object, chamber.board.shown), ["x", "y"], movedTo, droppedAt);
}

// A drag that starts where a click hits no object selects the objects it encloses, or with Shift held adds them to
// the selection ([UI-36], [UI-36b]); a press released in place leaves the click to select ([UI-7c]).
function marqueeGesture(chamber: Chamber, pressed: Point): Gesture {
  let corner: Point | null = null;

  return {
    passive: true,

    move(moved) {
      corner = moved.world;
      chamber.marquee = { from: pressed, to: corner };
    },

    release() {
      if (corner) {
        const enclosed = objectsInside(chamber.board.shown, pressed, corner, chamber.board.dotRadius());
        const kept = chamber.shiftHeld ? chamber.selection.ids.filter((id) => !enclosed.includes(id)) : [];
        chamber.selection.select([...kept, ...enclosed]);
      }

      return [];
    },
  };
}

// Dragging a corner of the one selected object resizes it, snapped as its kind snaps ([UI-8b], [UI-8c]); the
// opposite corner stays put.
function resizeGesture(chamber: Chamber, pressed: Point): Gesture | null {
  const handle = resizeHandleUnder(chamber, pressed);
  if (!handle) {
    return null;
  }

  const { object, corner, at } = handle;
  const reach = (2 * HANDLE_REACH) / viewScale(chamber.board.view);
  const smallest: Size = { w: Math.min(reach, object.w), h: Math.min(reach, object.h) };
  const grid = snapPeriod(object.kind, chamber.gestureGrid());

  function resizedTo(basis: BoardObject, to: Point): ObjectPatch {
    if (basis.kind === "image") {
      const { natural_w, natural_h } = basis.props as ImageProps;
      const origin = grid > 0 ? worldAnchor({ parent: basis.parent, x: 0, y: 0 }, chamber.board.shown) : { x: 0, y: 0 };

      return aspectResizePatch(basis, corner, { x: to.x - at.x, y: to.y - at.y }, { w: natural_w, h: natural_h }, smallest, grid, origin);
    }

    if (grid > 0) {
      return gridResizePatch(basis, corner, at, to, smallest, grid, worldAnchor({ parent: basis.parent, x: 0, y: 0 }, chamber.board.shown));
    }

    return resizePatch(basis, corner, { x: to.x - at.x, y: to.y - at.y }, smallest);
  }

  const gesture = editGesture(chamber, pressed, object, at, ["x", "y", "w", "h"], resizedTo);

  return { ...gesture, sizedId: object.id };
}

function boxGesture(chamber: Chamber, kind: BoxKind, pressed: Point): Gesture {
  const id = newId();
  const grid = snapPeriod(kind, chamber.gestureGrid());
  const corner = gridPoint(pressed, grid);
  const preview = createPreview();
  let box: NewObject = newBox(kind, id, corner, corner, chamber.toolStyle());

  return {
    preview,
    sizedId: id,

    move(moved) {
      box = newBox(kind, id, corner, gridPoint(moved.world, grid), chamber.toolStyle());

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

      const placed = { ...box, ...dropPatch(box, { x: box.x, y: box.y }, chamber.board.shown) } as NewObject;
      preview.adds.set(id, placed);

      return [{ type: "add", object: placed }];
    },
  };
}

// Dragging with the line tool draws a stroke, shown as drawn, which on release becomes a line bending through the
// stroke simplified, each end attached or Free as a dragged end would be ([UI-16]); a click without a drag draws
// nothing ([UI-24e]). The line is parented by where its ends lie ([ROOM-2b], [ROOM-3]).
function lineGesture(chamber: Chamber, pressed: Point): Gesture {
  const id = newId();
  const grid = chamber.gestureGrid();
  const reach = ATTACH_REACH;
  const tolerance = STROKE_TOLERANCE / viewScale(chamber.board.view);
  const preview = createPreview();
  const stroke: Point[] = [pressed];

  return {
    preview,

    move(moved) {
      stroke.push(moved.world);
      chamber.stroke = [...stroke];
    },

    release() {
      const drawn = newLine(id, stroke, chamber.board.shown, reach, grid, tolerance, chamber.toolStyle(), chamber.board.dotRadius());
      if (!drawn) {
        return [];
      }

      const line = { ...drawn, ...dropPatch(drawn, { x: drawn.x, y: drawn.y }, chamber.board.shown) } as NewObject;
      preview.adds.set(id, line);

      return [{ type: "add", object: line }];
    },
  };
}

// The gesture a left press starts with a tool, if any.
export function toolGesture(chamber: Chamber, tool: Tool, at: PointerAt): Gesture | null {
  const pressed = at.world;

  switch (tool) {
    case "select":
      return (
        polygonGesture(chamber, pressed) ??
        resizeGesture(chamber, pressed) ??
        lineEndGesture(chamber, pressed) ??
        lineBendGesture(chamber, pressed) ??
        labelGesture(chamber, pressed) ??
        moveGesture(chamber, pressed) ??
        marqueeGesture(chamber, pressed)
      );
    case "pan":
      return panGesture(chamber, at);
    case "line":
      return lineGesture(chamber, pressed);
    case "room":
      return boxGesture(chamber, "room", pressed);
    case "poi":
      return poiShapeOf(chamber.toolStyle()) === "point" ? null : boxGesture(chamber, "poi", pressed);
    default:
      return null;
  }
}
