// What the tools' gestures share: the gesture that edits an object by carrying one of its points, the box a placing
// tool draws, and the size readout shown while drawing or resizing.

import { gridPoint, snapPeriod, worldAnchor } from "../domain/geometry";
import { ATTACH_REACH, attachmentAt } from "../domain/lines";
import { createPreview, gesturePatch, hasArea, newBox, pendingPlacement, reframed } from "../domain/model";
import type { BoxKind, Preview, Style } from "../domain/model";
import { drawnSizeReading, sizeReading, sizeText } from "../domain/scale";
import { newId } from "../domain/sync";
import type { BoardObject, NewObject, ObjectOpDraft, ObjectPatch, PatchField, Point } from "../domain/wire";
import { updateOf } from "../domain/wire";
import type { Gesture, GestureOverlay, ToolContext } from "./context";
import { landed } from "./landing";

// The gap between the size readout and the object it measures, in CSS pixels at every zoom.
const SIZE_READOUT_GAP = 16;

// Whether a line end released at any of `pointers` would attach to an image whose add op is not yet issued, which no op
// can name yet ([LINE-5], [UI-5t]); announces the refusal when so.
export function refusedOnImageAdd(ctx: ToolContext, pointers: readonly Point[]): boolean {
  const refused = pointers.some((pointer) => {
    const object = attachmentAt(ctx.shown, pointer, ATTACH_REACH, ctx.dotRadius());

    return object !== null && ctx.isImageAdd(object.id);
  });

  if (refused) {
    ctx.refuseImageAttach();
  }

  return refused;
}

export type ValuesAt = (basis: BoardObject, carried: Point) => ObjectPatch;

// Selects `ids` unless they are already the selection, so a drag that leaves the selection as it was does not change
// it. Echoes never select ([UI-24l]).
export function selectUnlessSelected(ctx: ToolContext, ids: readonly string[]): void {
  if (ids.length !== ctx.selection.length || ids.some((id) => !ctx.selection.includes(id))) {
    ctx.select(ids);
  }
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
export function editGesture(ctx: ToolContext, pressed: Point, object: BoardObject, point: Point, carries: readonly PatchField[], valuesAt: ValuesAt, releasedAt: ValuesAt = valuesAt): Gesture & { preview: Preview } {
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

// The size of the room, hex, POI or frame being drawn, or of any object being resized, as `<w> × <h> <unit>` just below it
// ([UI-25], [UI-25b], [UI-25c]), once the gesture's preview holds it; none before ([UI-25d]). A box being `drawn` reads
// in the scale of where it lands, any other in that of where it belongs ([SCALE-16] to [SCALE-19]).
export function sizeShown(ctx: ToolContext, id: string, preview: Preview, drawn: boolean): GestureOverlay | null {
  const object = ctx.shown.get(id);
  const entry = ctx.entryOf(id);

  if (!object || !entry || !(preview.adds.has(id) || preview.patches.has(id))) {
    return null;
  }

  const bottom = Math.max(...entry.corners.map((corner) => corner.y));

  const reading = (drawn ? drawnSizeReading : sizeReading)(object, ctx.shown, ctx.scales);

  return { sizeReadout: { text: sizeText(object, reading), x: entry.center.x, y: bottom + ctx.reach(SIZE_READOUT_GAP) } };
}

// The box a drag draws from the press to the pointer, both snapped to `grid`, previewed once it has area. `draw`
// makes the object the box becomes, and `released` gives the ops a release over an area sends.
export function dragBoxGesture<T extends NewObject>(
  ctx: ToolContext,
  pressed: Point,
  grid: number,
  draw: (id: string, from: Point, to: Point, style: Style) => T,
  released: (box: T, preview: Preview) => ObjectOpDraft[],
): Gesture {
  const id = newId();
  const corner = gridPoint(pressed, grid);
  const preview = createPreview();
  let box = draw(id, corner, corner, ctx.toolStyle());

  return {
    preview,
    overlay: () => sizeShown(ctx, id, preview, true),

    move(moved) {
      box = draw(id, corner, gridPoint(moved.world, grid), ctx.toolStyle());

      if (hasArea(box)) {
        preview.adds.set(id, box);
      } else {
        preview.adds.delete(id);
      }
    },

    release: () => (hasArea(box) ? released(box, preview) : []),
  };
}

// The box a drag draws, parented on release by where it lands.
export function landingBoxGesture<T extends NewObject>(ctx: ToolContext, pressed: Point, grid: number, draw: (id: string, from: Point, to: Point, style: Style) => T): Gesture {
  return dragBoxGesture(ctx, pressed, grid, draw, (box, preview) => {
    const placed = landed(ctx, box);
    preview.adds.set(placed.id, placed);

    return [{ type: "add", object: placed }];
  });
}

// The room or POI a drag draws.
export function boxGesture(ctx: ToolContext, kind: BoxKind, pressed: Point): Gesture {
  return landingBoxGesture(ctx, pressed, snapPeriod(kind, ctx.grid()), (id, from, to, style) => newBox(kind, id, from, to, style));
}
