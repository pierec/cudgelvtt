// The pan tool: a press drags the view.

import { panBy } from "../domain/view";
import { clearSelectionOnMiss } from "./clicks";
import type { Gesture, PointerAt, ToolContext } from "./context";
import { entryUnder } from "./handles";
import type { ToolBehavior } from "./tool";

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

export const PAN_TOOL: ToolBehavior = {
  name: "pan",
  key: { code: "Digit1", label: "1" },
  oneShot: false,
  pans: true,
  press: panGesture,

  click(ctx, at, { shift }) {
    clearSelectionOnMiss(ctx, entryUnder(ctx, at), shift);
    return null;
  },
};
