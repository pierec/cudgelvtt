// Moving the selection together: dragging one selected object moves every selected object by as much ([UI-37]).

import { dropParent, isFullyAttached, snappedCorner, worldAnchor } from "./geometry";
import type { Objects } from "./geometry";
import type { BoardObject, ObjectPatch, Point } from "./wire";

// The selected objects a group move patches. A child whose room or frame, or whose room's frame, is selected follows
// it ([ROOM-5], [FRAME-5]) and a line with no Free end and no bends follows the objects its ends are attached to
// ([LINE-3b]), so none is patched ([UI-37e]); a line with bends is patched to carry them ([UI-37g]).
export function groupMovers(selection: readonly string[], objects: Objects): BoardObject[] {
  const selected = new Set(selection);
  const parentSelected = (object: BoardObject): boolean => {
    const parent = objects.get(object.parent);

    return parent !== undefined && (selected.has(parent.id) || selected.has(parent.parent));
  };
  const follows = (object: BoardObject): boolean =>
    parentSelected(object) || (object.kind === "line" && isFullyAttached(object) && (object.props.bends ?? []).length === 0);

  return selection.map((id) => objects.get(id)).filter((object): object is BoardObject => object !== undefined && !follows(object));
}

// How far a group move carries every object when the pointer has travelled `travel` since the press: as far as the
// dragged object goes, snapped to the grid as it would be if moved alone ([UI-37c]), though never to a room's outline
// ([UI-37d]). An axis whose anchor snaps back to where it was does not move ([SYNC-8b]).
export function groupOffset(dragged: BoardObject, travel: Point, objects: Objects, grid: number): Point {
  const from = worldAnchor(dragged, objects);
  const to = snappedCorner(dragged, { x: from.x + travel.x, y: from.y + travel.y }, grid);

  return { x: to.x - from.x, y: to.y - from.y };
}

function isStill(offset: Point): boolean {
  return offset.x === 0 && offset.y === 0;
}

function shifted(object: BoardObject, offset: Point): BoardObject {
  return { ...object, x: object.x + offset.x, y: object.y + offset.y };
}

// The patches previewing a group move by `offset`, each object under the parent it has: parenting waits for the drop
// ([ROOM-3]).
export function groupDragPatches(movers: readonly BoardObject[], offset: Point): Map<string, ObjectPatch> {
  if (isStill(offset)) {
    return new Map();
  }

  return new Map(movers.map((object) => [object.id, { x: object.x + offset.x, y: object.y + offset.y }]));
}

// The patches a group move by `offset` drops with, `movers` and `objects` being the board as it stands at the drop:
// each object parented by where it lands, with every moved room at its new place ([UI-37f], [ROOM-3]). Each patch
// names its parent with the coordinates against that parent's anchor or the world ([ROOM-4]), so it lands where it
// was shown even if someone else reparents it before the patch applies. None when nothing moved ([SYNC-8b]).
export function groupDropPatches(movers: readonly BoardObject[], offset: Point, objects: Objects): Map<string, ObjectPatch> {
  return isStill(offset) ? new Map() : groupLandingPatches(movers, offset, objects);
}

// The patches landing `movers` moved by `offset`, as a group move drops them, even when they did not move: a paste
// lands its objects so ([UI-34e]).
export function groupLandingPatches(movers: readonly BoardObject[], offset: Point, objects: Objects): Map<string, ObjectPatch> {
  const landed = new Map(objects);
  for (const object of movers) {
    landed.set(object.id, shifted(object, offset));
  }

  return new Map(movers.map((object) => [object.id, landedPatch(landed.get(object.id)!, landed)]));
}

function landedPatch(object: BoardObject, landed: Objects): ObjectPatch {
  const anchor = worldAnchor(object, landed);
  const parent = dropParent(object, anchor, landed);
  const parentId = parent?.id ?? "";

  if (parentId === object.parent) {
    return { parent: parentId, x: object.x, y: object.y };
  }

  const origin = parent ? worldAnchor(parent, landed) : { x: 0, y: 0 };

  return { parent: parentId, x: anchor.x - origin.x, y: anchor.y - origin.y };
}
