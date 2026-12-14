// The gestures a press with the select tool starts: dragging a handle, a label, an object or the selection, or a
// marquee.

import { aspectResizePatch, anchorKeepingUpdates, dragPosition, dropPatch, gridPoint, gridResizePatch, polygonVertices, reshapedPolygon, resizePatch, SQUARE_GUIDE, snapPeriod, worldAnchor } from "../domain/geometry";
import type { GridGuide, Objects, Size } from "../domain/geometry";
import { hexGuideOf, hexSize } from "../domain/hex";
import { groupDragPatches, groupDropPatches, groupMovers, groupOffset } from "../domain/group";
import { ATTACH_REACH, bendAt, lineEndAt, lineParentPatch, sameLineEnd, withBends } from "../domain/lines";
import { objectsInside } from "../domain/marquee";
import { createPreview } from "../domain/model";
import type { Preview } from "../domain/model";
import type { BoardObject, ImageProps, LabelOffset, LineObject, LineProps, NewObject, ObjectPatch, OutlineProps, Point, UpdateOpDraft } from "../domain/wire";
import { updateOf } from "../domain/wire";
import type { RenderItem } from "../render/layout";
import { HANDLE_REACH } from "../render/pick";
import type { Gesture, ToolContext } from "./context";
import { editGesture, refusedOnImageAdd, selectUnlessSelected, sizeShown } from "./gestures";
import { entryUnder, labelEntryUnder, lineBendUnder, lineEndUnder, polygonHandleUnder, resizeHandleUnder, selectedFrameInteriorUnder, selectedLabelUnder } from "./handles";
import { landed } from "./landing";

// Dragging an end of the selected line attaches it to the object it is released over or near, or leaves it Free
// where it is dropped ([LINE-5], [LINE-5b], [LINE-5c]); the release parents the line by where its ends then lie
// ([LINE-7]). A release that would attach it to an image still uploading comes to nothing ([UI-5t]).
function lineEndGesture(ctx: ToolContext, pressed: Point): Gesture | null {
  const end = lineEndUnder(ctx, pressed);
  if (!end) {
    return null;
  }

  const grid = ctx.grid();
  const reach = ATTACH_REACH;
  const grab = { x: pressed.x - end.at.x, y: pressed.y - end.at.y };
  const pointerAt = (carried: Point): Point => ({ x: carried.x + grab.x, y: carried.y + grab.y });
  let refused = false;

  function draggedTo(basis: BoardObject, carried: Point): ObjectPatch {
    const props = basis.props as LineProps;
    const pointer = pointerAt(carried);
    const moved = lineEndAt(worldAnchor(basis, ctx.shown), pointer, carried, ctx.shown, reach, grid, ctx.dotRadius());

    if (sameLineEnd(moved, props.points[end!.index])) {
      return { props };
    }

    return { props: { ...props, points: props.points.map((each, index) => (index === end!.index ? moved : each)) } };
  }

  function releasedAt(basis: BoardObject, carried: Point): ObjectPatch {
    refused = refusedOnImageAdd(ctx, [pointerAt(carried)]);

    const values = draggedTo(basis, carried);
    const line = { ...basis, ...values } as LineObject;

    return { ...values, ...lineParentPatch(line, ctx.shown) };
  }

  const gesture = editGesture(ctx, pressed, end.line, end.at, ["props"], draggedTo, releasedAt);

  return {
    ...gesture,

    release(mods) {
      const issued = gesture.release(mods);

      return refused ? [] : issued;
    },
  };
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
// goes on from where it appeared, keeping the point it holds under the pointer ([UI-99i]). The placeholder shows where
// the pointer takes it; the release comes to an update of it to where the drag has it, unless that is where it rests
// without the drag, which the send gives the placeholder, or refuses while edits are paused, leaving it where it was, a
// marker at the very point it held ([UI-5r], [UI-99h]).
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
  let placed: NewObject | null = null;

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
      const object = withoutZ(shown);
      const to = { x: pointer.x - grab.x, y: pointer.y - grab.y };
      placed = marker ? { ...object, ...gridPoint(to, snapPeriod("image", ctx.grid())) } : landed(ctx, object, { at: to, grid: ctx.grid() });

      ctx.dragImageAdd(id, placed);
    },

    release() {
      const dragged = ctx.shown.get(id);
      ctx.dragImageAdd(id, null);
      const resting = ctx.shown.get(id);

      if (!placed || !dragged || !resting || !ctx.isImageAdd(id) || samePlace(dragged, resting)) {
        return [];
      }

      return [updateOf(dragged, { parent: dragged.parent, x: dragged.x, y: dragged.y })];
    },

    abandon() {
      ctx.dragImageAdd(id, null);
    },
  };
}

function isMarkerEntry(entry: RenderItem | undefined): boolean {
  return entry?.kind === "image" && entry.marker !== undefined;
}

function withoutZ(object: BoardObject): NewObject {
  const { z: _z, ...rest } = object;

  return rest as NewObject;
}

function samePlace(object: BoardObject, other: BoardObject): boolean {
  return object.parent === other.parent && object.x === other.x && object.y === other.y;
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

  return { ...anchorKeeping(ctx, object.id, gesture), guide: guide && (() => guide), overlay: () => sizeShown(ctx, object.id, gesture.preview, false) };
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

// The gesture a press with the select tool starts: on a handle of the one selected object it drags that handle, else
// it drags the label, the placeholder or the object under it, else it draws a marquee.
export function selectGesture(ctx: ToolContext, pressed: Point): Gesture {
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
}
