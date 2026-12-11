// The gestures a press on the board starts, from the press to the release.

import { adoptedBy, anchorKeepingUpdates, aspectResizePatch, dragPosition, dropPatch, gridPoint, gridResizePatch, polygonVertices, reshapedPolygon, resizePatch, SQUARE_GUIDE, snapPeriod, worldAnchor } from "../domain/geometry";
import type { GridGuide, Objects, Size } from "../domain/geometry";
import { hexGuideOf, hexSize } from "../domain/hex";
import { groupDragPatches, groupDropPatches, groupMovers, groupOffset } from "../domain/group";
import { ATTACH_REACH, bendAt, lineEndAt, lineParentPatch, lineStyle, newLine, sameLineEnd, withBends } from "../domain/lines";
import { objectsInside } from "../domain/marquee";
import { createPreview, gesturePatch, hasArea, newBox, newFrame, pendingPlacement, poiShapeOf, reframed } from "../domain/model";
import type { BoxKind, Preview } from "../domain/model";
import { panBy } from "../domain/view";
import { newId } from "../domain/sync";
import type { BoardObject, ImageProps, LabelOffset, LineObject, LineProps, NewObject, ObjectOpDraft, ObjectPatch, OutlineProps, PatchField, Point, UpdateOpDraft } from "../domain/wire";
import { updateOf } from "../domain/wire";
import type { RenderItem } from "../render/layout";
import { HANDLE_REACH } from "../render/pick";
import type { Gesture, GestureOverlay, PointerAt, Tool, ToolContext } from "./context";
import { entryUnder, labelEntryUnder, lineBendUnder, lineEndUnder, polygonHandleUnder, resizeHandleUnder, selectedFrameInteriorUnder, selectedLabelUnder } from "./handles";

// Selects `ids` unless they are already the selection, so a drag that leaves the selection as it was does not change
// it. Echoes never select ([UI-24l]).
function selectUnlessSelected(ctx: ToolContext, ids: readonly string[]): void {
  if (ids.length !== ctx.selection.length || ids.some((id) => !ctx.selection.includes(id))) {
    ctx.select(ids);
  }
}

// How far, in CSS pixels, a drawn stroke may stray from the line it comes down to.
const STROKE_TOLERANCE = 8;

// The gap between the size readout and the object it measures, in CSS pixels at every zoom.
const SIZE_READOUT_GAP = 16;

type ValuesAt = (basis: BoardObject, carried: Point) => ObjectPatch;

export function panGesture(ctx: ToolContext, at: PointerAt): Gesture {
  let last = at.client;

  return {
    move(moved) {
      ctx.changeView((view) => panBy(view, moved.client.x - last.x, moved.client.y - last.y));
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
function editGesture(ctx: ToolContext, pressed: Point, object: BoardObject, point: Point, carries: readonly PatchField[], valuesAt: ValuesAt, releasedAt: ValuesAt = valuesAt): Gesture & { preview: Preview } {
  const held = pendingPlacement(object, ctx.committed.get(object.id));
  const pressAnchor = worldAnchor({ parent: object.parent, x: 0, y: 0 }, ctx.shown);
  const preview = createPreview();
  let carried = point;

  const travelled = (): boolean => carried.x !== point.x || carried.y !== point.y;

  function patchFrom(valuesOf: ValuesAt): ObjectPatch {
    if (!travelled()) {
      return {};
    }

    const board = ctx.boardWithout(preview);
    const shown = board.get(object.id) ?? object;
    const parent = held.includes("parent") ? object.parent : shown.parent;
    const fields = object as unknown as Record<string, unknown>;
    const ownFields = Object.fromEntries(["parent", ...carries, ...held].map((field) => [field, fields[field]]));
    const basis = reframed({ ...shown, ...ownFields } as BoardObject, pressAnchor, parent, board);
    const values = valuesOf(basis, carried);
    const parentKind = board.get(values.parent ?? basis.parent)?.kind;

    return gesturePatch(basis, values, held, parentKind);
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
        selectUnlessSelected(ctx, [object.id]);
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
function lineEndGesture(ctx: ToolContext, pressed: Point): Gesture | null {
  const end = lineEndUnder(ctx, pressed);
  if (!end) {
    return null;
  }

  const grid = ctx.grid();
  const reach = ATTACH_REACH;
  const grab = { x: pressed.x - end.at.x, y: pressed.y - end.at.y };

  function draggedTo(basis: BoardObject, carried: Point): ObjectPatch {
    const props = basis.props as LineProps;
    const pointer = { x: carried.x + grab.x, y: carried.y + grab.y };
    const moved = lineEndAt(worldAnchor(basis, ctx.shown), pointer, carried, ctx.shown, reach, grid, ctx.dotRadius());

    if (sameLineEnd(moved, props.points[end!.index])) {
      return { props };
    }

    return { props: { ...props, points: props.points.map((each, index) => (index === end!.index ? moved : each)) } };
  }

  function releasedAt(basis: BoardObject, carried: Point): ObjectPatch {
    const values = draggedTo(basis, carried);
    const line = { ...basis, ...values } as LineObject;

    return { ...values, ...lineParentPatch(line, ctx.shown) };
  }

  return editGesture(ctx, pressed, end.line, end.at, ["props"], draggedTo, releasedAt);
}

// Dragging a bend handle of the selected line moves that bend, and dragging the handle in the middle of a span
// inserts a bend there and moves it ([UI-53], [UI-54]); bends are never snapped ([UI-8b]).
function lineBendGesture(ctx: ToolContext, pressed: Point): Gesture | null {
  const handle = lineBendUnder(ctx, pressed);
  if (!handle) {
    return null;
  }

  const { index, insert } = handle;

  function bentTo(basis: BoardObject, carried: Point): ObjectPatch {
    const props = basis.props as LineProps;
    const bends = props.bends ?? [];
    const bend = bendAt(worldAnchor(basis, ctx.shown), carried);
    const moved = insert ? [...bends.slice(0, index), bend, ...bends.slice(index)] : bends.map((each, position) => (position === index ? bend : each));

    return { props: withBends(props, moved) };
  }

  return editGesture(ctx, pressed, handle.line, handle.at, ["props"], bentTo);
}

// Dragging a vertex handle of the selected polygon moves that vertex, and dragging an edge handle inserts one
// there and moves it, snapped as its kind snaps; the box is refitted to the vertices, and children stay put in the world
// ([UI-28], [UI-28b], [UI-8c], [ROOM-7b]).
function polygonGesture(ctx: ToolContext, pressed: Point): Gesture | null {
  const handle = polygonHandleUnder(ctx, pressed);
  if (!handle) {
    return null;
  }

  const grid = snapPeriod(handle.object.kind, ctx.grid());
  const { index, edge } = handle;

  function reshaped(basis: BoardObject, carried: Point): ObjectPatch {
    const vertices = polygonVertices(basis, ctx.shown);
    const at = gridPoint(carried, grid);
    const unchanged = { props: basis.props };
    const vertex = vertices[index];

    if (!vertex || (!edge && at.x === vertex.x && at.y === vertex.y)) {
      return unchanged;
    }

    const moved = edge ? [...vertices.slice(0, index + 1), at, ...vertices.slice(index + 1)] : vertices.map((each, position) => (position === index ? at : each));

    return reshapedPolygon(basis, moved, ctx.shown) ?? unchanged;
  }

  return anchorKeeping(ctx, handle.object.id, editGesture(ctx, pressed, handle.object, handle.at, ["x", "y", "w", "h", "props"], reshaped));
}

// Dragging the label of the one selected object moves only the label, adding to its offset and never snapped
// ([UI-30], [UI-30c]).
function labelGesture(ctx: ToolContext, pressed: Point): Gesture | null {
  const label = selectedLabelUnder(ctx, pressed);
  if (!label) {
    return null;
  }

  const { at } = label;

  function draggedTo(basis: BoardObject, carried: Point): ObjectPatch {
    const props = basis.props as OutlineProps;
    const offset: LabelOffset = props.label_at ?? { dx: 0, dy: 0 };

    return { props: { ...props, label_at: { dx: offset.dx + carried.x - at.x, dy: offset.dy + carried.y - at.y } } };
  }

  return editGesture(ctx, pressed, label.object, at, ["props"], draggedTo);
}

// Dragging one of several selected objects moves them all by as much as it moves, snapped as it alone would be
// ([UI-37], [UI-37c], [UI-37d]); the objects that follow others get no patch ([UI-37e]), and the rest are parented
// where they land ([UI-37f]). The patches go as one op on release ([SYNC-8], [SYNC-12]).
// The offset is fixed by the press, except a hex lead snaps its current box after a peer's edit. Each object moves
// from where the board, without this gesture's preview, has it by then.
function groupMoveGesture(ctx: ToolContext, pressed: Point, dragged: BoardObject, guide: () => GridGuide): Gesture {
  const grid = ctx.grid();
  const pressedOn = ctx.shown;
  const selectedIds = [...ctx.selection];
  const moverIds = groupMovers(selectedIds, pressedOn).map((object) => object.id);
  const preview = createPreview();
  let offset: Point = { x: 0, y: 0 };
  let travel = offset;

  const board = (): Objects => ctx.boardWithout(preview);
  const touchesHex = (objects: Objects): boolean => selectedIds.some((id) => {
    const object = objects.get(id);

    return object?.kind === "hex" || (object !== undefined && objects.get(object.parent)?.kind === "hex");
  });
  const beganWithHex = touchesHex(pressedOn);

  function moversOn(objects: Objects): BoardObject[] {
    // A reparent can make a selected hex or child start or stop following another selected object.
    if (beganWithHex || touchesHex(objects)) {
      return groupMovers(selectedIds, objects);
    }

    return moverIds.map((id) => objects.get(id)).filter((object): object is BoardObject => object !== undefined);
  }

  function offsetOn(objects: Objects): Point {
    if (dragged.kind !== "hex") {
      return offset;
    }

    if (travel.x === 0 && travel.y === 0) {
      return travel;
    }

    return groupOffset(objects.get(dragged.id) ?? dragged, travel, objects, grid);
  }

  function reshow(): void {
    const objects = board();
    preview.patches = groupDragPatches(moversOn(objects), offsetOn(objects));
  }

  return {
    guide,
    preview,
    reshow,

    move(moved) {
      travel = { x: moved.world.x - pressed.x, y: moved.world.y - pressed.y };
      if (dragged.kind !== "hex") {
        offset = groupOffset(dragged, travel, pressedOn, grid);
      }
      reshow();
    },

    release() {
      const objects = board();
      const movers = moversOn(objects);
      const patches = groupDropPatches(movers, offsetOn(objects), objects);
      preview.patches = patches;

      return movers.filter((object) => patches.has(object.id)).map((object): UpdateOpDraft => updateOf(object, patches.get(object.id)!));
    },
  };
}

// An unselected object is moved by its label as by its body, whichever is drawn later ([UI-30b]). A selected one
// moves the whole selection with it ([UI-37]); an unselected one moves alone and becomes the only selection
// ([UI-37b]). A press in a selected frame's empty interior moves as one on that frame does ([FRAME-13]); in an
// unselected frame's it starts no move, so the drag selects by marquee ([UI-36]).
function moveGesture(ctx: ToolContext, pressed: Point): Gesture | null {
  const body = entryUnder(ctx, pressed) ?? selectedFrameInteriorUnder(ctx, pressed);
  const label = labelEntryUnder(ctx, pressed);
  const top = label && (!body || ctx.renderList.indexOf(label) > ctx.renderList.indexOf(body)) ? label : body;
  const object = top && ctx.shown.get(top.id);
  if (!object) {
    return null;
  }

  const guide = (): GridGuide => {
    if (object.kind !== "hex") {
      return SQUARE_GUIDE;
    }

    const shown = ctx.shown.get(object.id);
    return hexGuideOf(shown?.kind === "hex" ? shown : object);
  };
  if (ctx.selection.length > 1 && ctx.selection.includes(object.id)) {
    return groupMoveGesture(ctx, pressed, object, guide);
  }

  const grid = ctx.grid();
  const movedTo = (basis: BoardObject, anchor: Point): ObjectPatch => dragPosition(basis, anchor, ctx.shown, grid);
  const droppedAt = (basis: BoardObject, anchor: Point): ObjectPatch => dropPatch(basis, anchor, ctx.shown, grid);

  return {
    ...editGesture(ctx, pressed, object, worldAnchor(object, ctx.shown), ["x", "y"], movedTo, droppedAt),
    guide,
  };
}

// Moving an image placeholder before its add op is issued changes its preview and its final box, and sends no op
// ([UI-5e]). Once the op is issued the ordinary move gesture takes over, whose edits are updates ([UI-24q]). A
// drop-point marker moves its point, snapped as an image's corner snaps ([UI-99g]); if its box arrives mid-drag, the box
// goes on from where it appeared, keeping the point it holds under the pointer ([UI-99i]).
function imageAddGesture(ctx: ToolContext, pressed: Point): Gesture | null {
  const hit = entryUnder(ctx, pressed);
  const id = hit && ctx.isImageAdd(hit.id) ? hit.id : undefined;
  const pressedOn = id === undefined ? undefined : ctx.shown.get(id);
  if (id === undefined || !pressedOn) {
    return null;
  }

  const grabOf = (object: BoardObject, at: Point): Point => {
    const anchor = worldAnchor(object, ctx.shown);

    return { x: at.x - anchor.x, y: at.y - anchor.y };
  };

  let marker = isMarkerEntry(hit);
  let pointer = pressed;
  let grab = grabOf(pressedOn, pressed);

  return {
    guide: () => SQUARE_GUIDE,
    move(moved) {
      const shown = ctx.shown.get(id);
      if (!shown) {
        return;
      }

      if (marker && !isMarkerEntry(ctx.entryOf(id))) {
        marker = false;
        grab = grabOf(shown, pointer);
      }

      pointer = moved.world;
      const { z: _z, ...object } = shown;
      const to = { x: pointer.x - grab.x, y: pointer.y - grab.y };
      const landed = marker ? gridPoint(to, snapPeriod("image", ctx.grid())) : dropPatch(object, to, ctx.shown, ctx.grid());

      ctx.moveImageAdd(id, { ...object, ...landed } as NewObject);
    },

    release: () => [],
  };
}

function isMarkerEntry(entry: RenderItem | undefined): boolean {
  return entry?.kind === "image" && entry.marker !== undefined;
}

// A drag that starts where a click hits no object selects the objects it encloses, or with Shift held adds them to
// the selection ([UI-36], [UI-36b]); a press released in place leaves the click to select ([UI-7c]).
function marqueeGesture(ctx: ToolContext, pressed: Point): Gesture {
  let corner: Point | null = null;

  return {
    passive: true,

    move(moved) {
      corner = moved.world;
    },

    release({ shift }) {
      if (corner) {
        const enclosed = objectsInside(ctx.shown, pressed, corner, ctx.dotRadius());
        const kept = shift ? ctx.selection.filter((id) => !enclosed.includes(id)) : [];
        selectUnlessSelected(ctx, [...kept, ...enclosed]);
      }

      return [];
    },

    overlay: () => (corner ? { marquee: [pressed, corner] } : null),
  };
}

// Dragging a corner of the one selected object resizes it, snapped as its kind snaps ([UI-8b], [UI-8c]); the
// opposite corner stays put.
function resizeGesture(ctx: ToolContext, pressed: Point): Gesture | null {
  const handle = resizeHandleUnder(ctx, pressed);
  if (!handle) {
    return null;
  }

  const { object, corner, at } = handle;
  if (ctx.isImageAdd(object.id)) {
    // A placeholder has no size of its own to change until its add is issued ([UI-5d]); resizing is inert.
    return { move: () => {}, release: () => [] };
  }

  const reach = ctx.reach(2 * HANDLE_REACH);
  const smallest: Size = { w: Math.min(reach, object.w), h: Math.min(reach, object.h) };
  const grid = snapPeriod(object.kind, ctx.grid());
  const guide = object.kind === "hex" ? hexGuideOf(object) : undefined;

  function resizedTo(basis: BoardObject, to: Point): ObjectPatch {
    if (basis.kind === "hex") {
      return aspectResizePatch(basis, corner, { x: to.x - at.x, y: to.y - at.y }, hexSize(basis.props.orientation, 1), smallest, 0, { x: 0, y: 0 });
    }

    if (basis.kind === "image") {
      const { natural_w, natural_h } = basis.props as ImageProps;
      const origin = grid > 0 ? worldAnchor({ parent: basis.parent, x: 0, y: 0 }, ctx.shown) : { x: 0, y: 0 };

      return aspectResizePatch(basis, corner, { x: to.x - at.x, y: to.y - at.y }, { w: natural_w, h: natural_h }, smallest, grid, origin);
    }

    if (grid > 0) {
      return gridResizePatch(basis, corner, at, to, smallest, grid, worldAnchor({ parent: basis.parent, x: 0, y: 0 }, ctx.shown));
    }

    return resizePatch(basis, corner, { x: to.x - at.x, y: to.y - at.y }, smallest);
  }

  const gesture = editGesture(ctx, pressed, object, at, ["x", "y", "w", "h"], resizedTo);

  return { ...anchorKeeping(ctx, object.id, gesture), guide: guide && (() => guide), overlay: () => sizeShown(ctx, object.id, gesture.preview) };
}

// A resize of a room or a frame that moves its anchor offsets each of its children against the move, so none moves in
// the world: the children's updates follow the container's in the release's batch, one undo step ([ROOM-7b]).
function anchorKeeping(ctx: ToolContext, id: string, gesture: Gesture & { preview: Preview }): Gesture & { preview: Preview } {
  const { preview } = gesture;
  let shownChildren: readonly string[] = [];

  function showChildren(): UpdateOpDraft[] {
    const board = ctx.boardWithout(preview);
    const container = board.get(id);
    const patch = preview.patches.get(id);
    const children = container && patch ? anchorKeepingUpdates(container, patch, board) : [];

    for (const childId of shownChildren) {
      preview.patches.delete(childId);
    }

    for (const child of children) {
      preview.patches.set(child.id, child.patch);
    }

    shownChildren = children.map((child) => child.id);

    return children;
  }

  return {
    ...gesture,

    reshow() {
      gesture.reshow?.();
      showChildren();
    },

    move(moved) {
      gesture.move(moved);
      showChildren();
    },

    release(mods) {
      const issued = gesture.release(mods);

      return issued.length === 0 ? issued : [...issued, ...showChildren()];
    },
  };
}

// The size of the room, POI or frame being drawn, or of any object being resized, as `<w> × <h>` in whole world units just
// below it ([UI-25], [UI-25b], [UI-25c]), once the gesture's preview holds it; none before ([UI-25d]).
function sizeShown(ctx: ToolContext, id: string, preview: Preview): GestureOverlay | null {
  const object = ctx.shown.get(id);
  const entry = ctx.entryOf(id);

  if (!object || !entry || !(preview.adds.has(id) || preview.patches.has(id))) {
    return null;
  }

  const bottom = Math.max(...entry.corners.map((corner) => corner.y));

  return { sizeReadout: { text: `${Math.round(object.w)} × ${Math.round(object.h)}`, x: entry.center.x, y: bottom + ctx.reach(SIZE_READOUT_GAP) } };
}

function boxGesture(ctx: ToolContext, kind: BoxKind, pressed: Point): Gesture {
  const id = newId();
  const grid = snapPeriod(kind, ctx.grid());
  const corner = gridPoint(pressed, grid);
  const preview = createPreview();
  let box: NewObject = newBox(kind, id, corner, corner, ctx.toolStyle());

  return {
    preview,
    overlay: () => sizeShown(ctx, id, preview),

    move(moved) {
      box = newBox(kind, id, corner, gridPoint(moved.world, grid), ctx.toolStyle());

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

      const placed = { ...box, ...dropPatch(box, { x: box.x, y: box.y }, ctx.shown) } as NewObject;
      preview.adds.set(id, placed);

      return [{ type: "add", object: placed }];
    },
  };
}

// Dragging with the frame tool draws a frame with the dragged box, snapped to the grid, world-parented on release
// ([FRAME-15], [FRAME-3c]); a click without a drag adds nothing ([UI-24e]). The frame adopts the world-parented rooms
// and objects inside it, each against its anchor, in the same batch as its add ([FRAME-4], [FRAME-4b]).
function frameGesture(ctx: ToolContext, pressed: Point): Gesture {
  const id = newId();
  const grid = ctx.grid();
  const corner = gridPoint(pressed, grid);
  const preview = createPreview();
  let frame: NewObject = newFrame(id, corner, corner, ctx.toolStyle());

  return {
    preview,
    overlay: () => sizeShown(ctx, id, preview),

    move(moved) {
      frame = newFrame(id, corner, gridPoint(moved.world, grid), ctx.toolStyle());

      if (hasArea(frame)) {
        preview.adds.set(id, frame);
      } else {
        preview.adds.delete(id);
      }
    },

    release() {
      if (!hasArea(frame)) {
        return [];
      }

      const board = ctx.boardWithout(preview);
      const adoptions = adoptedBy(frame, board).map((object): ObjectOpDraft => {
        const anchor = worldAnchor(object, board);
        const patch = { parent: id, x: anchor.x - frame.x, y: anchor.y - frame.y };
        preview.patches.set(object.id, patch);

        return updateOf(object, patch);
      });

      return [{ type: "add", object: frame }, ...adoptions];
    },
  };
}

// Dragging with the line tool draws a stroke, shown as drawn, which on release becomes a line bending through the
// stroke simplified, each end attached or Free as a dragged end would be ([UI-16]); a click without a drag draws
// nothing ([UI-24e]). The line is parented by where its ends lie ([ROOM-2b], [ROOM-3]).
function lineGesture(ctx: ToolContext, pressed: Point): Gesture {
  const id = newId();
  const grid = ctx.grid();
  const reach = ATTACH_REACH;
  const tolerance = ctx.reach(STROKE_TOLERANCE);
  const preview = createPreview();
  const stroke: Point[] = [pressed];

  return {
    preview,

    move(moved) {
      stroke.push(moved.world);
    },

    release() {
      const drawn = newLine(id, stroke, ctx.shown, reach, grid, tolerance, ctx.toolStyle(), ctx.dotRadius());
      if (!drawn) {
        return [];
      }

      const line = { ...drawn, ...dropPatch(drawn, { x: drawn.x, y: drawn.y }, ctx.shown) } as NewObject;
      preview.adds.set(id, line);

      return [{ type: "add", object: line }];
    },

    overlay: () => (stroke.length > 1 ? { stroke: { points: [...stroke], color: lineStyle(ctx.toolStyle()).color } } : null),
  };
}

// The gesture a left press starts with a tool, if any.
export function toolGesture(ctx: ToolContext, tool: Tool, at: PointerAt): Gesture | null {
  const pressed = at.world;

  switch (tool) {
    case "select":
      return (
        polygonGesture(ctx, pressed) ??
        resizeGesture(ctx, pressed) ??
        lineEndGesture(ctx, pressed) ??
        lineBendGesture(ctx, pressed) ??
        labelGesture(ctx, pressed) ??
        imageAddGesture(ctx, pressed) ??
        moveGesture(ctx, pressed) ??
        marqueeGesture(ctx, pressed)
      );
    case "pan":
      return panGesture(ctx, at);
    case "line":
      return lineGesture(ctx, pressed);
    case "room":
      return boxGesture(ctx, "room", pressed);
    case "frame":
      return frameGesture(ctx, pressed);
    case "poi":
      return poiShapeOf(ctx.toolStyle()) === "point" ? null : boxGesture(ctx, "poi", pressed);
    default:
      return null;
  }
}
