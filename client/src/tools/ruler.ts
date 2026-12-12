// The ruler: a click fixes a measurement's anchor, the pointer moves its other end, and the next click ends it, both
// clicks clearing the selection when they miss it ([UI-97b], [UI-98c]). Client-only: nothing is stored or sent ([UI-98h]).

import { rulerDistance, rulerEnd, rulerText } from "../domain/ruler";
import type { RulerMeasure } from "../domain/ruler";
import { screenToWorld, worldToScreen } from "../domain/view";
import type { Point } from "../domain/wire";
import { clearSelectionOnMiss } from "./clicks";
import type { Mode, ToolContext } from "./context";
import { entryUnder } from "./handles";
import type { ToolBehavior } from "./tool";

// Where a ruler's end lands at `pointer`, snapped under the member's snapping and the guide in force ([UI-98d]).
function measuredEnd(ctx: ToolContext, pointer: Point): Point {
  return ctx.grid() > 0 ? rulerEnd(pointer, ctx.shown, ctx.guide(), ctx.dotRadius()) : pointer;
}

// The measurement under way. Its moving end is held in canvas pixels and snapped as it is read, so it follows a
// zoom, a change of guide and a toggle of snapping without a pointer move ([UI-98e]); the anchor stays where it was
// clicked. Ending it, its click's double click does nothing more ([UI-98i]).
function rulerMode(measure: RulerMeasure): Mode {
  return {
    absorbsDoubleClick: true,

    click(ctx, clicked, { shift }) {
      clearSelectionOnMiss(ctx, entryUnder(ctx, clicked), shift);
      ctx.toolDone();

      return null;
    },

    hover: (ctx, at) => rulerMode({ from: measure.from, screen: worldToScreen(ctx.view, at.world.x, at.world.y) }),

    overlay(ctx) {
      const { from, screen } = measure;
      const to = measuredEnd(ctx, screenToWorld(ctx.view, screen.x, screen.y));

      return { ruler: { from, to, text: rulerText(rulerDistance(from, to)) } };
    },
  };
}

// The anchor is fixed under the guide in force before the click clears the selection ([UI-98e]).
function startMeasure(ctx: ToolContext, clicked: Point, shift: boolean): Mode {
  const from = measuredEnd(ctx, clicked);
  clearSelectionOnMiss(ctx, entryUnder(ctx, clicked), shift);

  return rulerMode({ from, screen: worldToScreen(ctx.view, clicked.x, clicked.y) });
}

export const RULER_TOOL: ToolBehavior = {
  name: "ruler",
  key: { code: "KeyZ", label: "Z", refusesShift: true },
  oneShot: true,
  click: (ctx, at, { shift }) => startMeasure(ctx, at, shift),
};
