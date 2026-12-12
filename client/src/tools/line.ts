// The line tool: a drag draws a line through the stroke.

import { SQUARE_GUIDE, dropPatch } from "../domain/geometry";
import { ATTACH_REACH, lineStyle, newLine } from "../domain/lines";
import { createPreview } from "../domain/model";
import { newId } from "../domain/sync";
import type { NewObject, Point } from "../domain/wire";
import { selectWithTool } from "./clicks";
import type { Gesture, ToolContext } from "./context";
import type { ToolBehavior } from "./tool";

// How far, in CSS pixels, a drawn stroke may stray from the line it comes down to.
const STROKE_TOLERANCE = 8;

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

export const LINE_TOOL: ToolBehavior = {
  name: "line",
  key: { code: "KeyE", label: "E" },
  oneShot: true,
  inspects: "line",
  press: (ctx, at) => lineGesture(ctx, at.world),

  click(ctx, at, { shift }) {
    selectWithTool(ctx, at, shift);
    return null;
  },

  guide: () => SQUARE_GUIDE,
};
