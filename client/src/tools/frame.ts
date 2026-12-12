// The frame tool: a drag draws a frame that adopts what lies inside it.

import { SQUARE_GUIDE, adoptedBy, worldAnchor } from "../domain/geometry";
import { newFrame } from "../domain/model";
import type { ObjectOpDraft, Point } from "../domain/wire";
import { updateOf } from "../domain/wire";
import { selectWithTool } from "./clicks";
import type { Gesture, ToolContext } from "./context";
import { dragBoxGesture } from "./gestures";
import type { ToolBehavior } from "./tool";

// Dragging with the frame tool draws a frame with the dragged box, snapped to the grid, world-parented on release
// ([FRAME-15], [FRAME-3c]); a click without a drag adds nothing ([UI-24e]). The frame adopts the world-parented rooms
// and objects inside it, each against its anchor, in the same batch as its add ([FRAME-4], [FRAME-4b]).
function frameGesture(ctx: ToolContext, pressed: Point): Gesture {
  return dragBoxGesture(ctx, pressed, ctx.grid(), newFrame, (frame, preview) => {
    const board = ctx.boardWithout(preview);
    const adoptions = adoptedBy(frame, board).map((object): ObjectOpDraft => {
      const anchor = worldAnchor(object, board);
      const patch = { parent: frame.id, x: anchor.x - frame.x, y: anchor.y - frame.y };
      preview.patches.set(object.id, patch);

      return updateOf(object, patch);
    });

    return [{ type: "add", object: frame }, ...adoptions];
  });
}

export const FRAME_TOOL: ToolBehavior = {
  name: "frame",
  key: { code: "KeyR", label: "R" },
  oneShot: true,
  inspects: "frame",
  press: (ctx, at) => frameGesture(ctx, at.world),

  click(ctx, at, { shift }) {
    selectWithTool(ctx, at, shift);
    return null;
  },

  guide: () => SQUARE_GUIDE,
};
