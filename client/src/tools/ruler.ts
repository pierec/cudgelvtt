// The ruler: a click fixes a measurement's anchor, the pointer moves its other end, and the next click ends it, both
// clicks clearing the selection when they miss it ([UI-97b], [UI-98c]). Client-only: nothing is stored or sent ([UI-98h]).

import { rulerDistance, rulerEnd } from "../domain/ruler";
import type { RulerMeasure } from "../domain/ruler";
import { lengthText, rulerReading, stepLine } from "../domain/scale";
import { screenToWorld, worldToScreen } from "../domain/view";
import type { Point } from "../domain/wire";
import { clearSelectionOnMiss } from "./clicks";
import type { Mode, ToolContext, ToolOutcome } from "./context";
import { entryUnder } from "./handles";
import type { ToolBehavior } from "./tool";

// Where a ruler's end lands at `pointer`, snapped under the member's snapping and the guide in force ([UI-98d]).
function measuredEnd(ctx: ToolContext, pointer: Point): Point {
  return ctx.grid() > 0 ? rulerEnd(pointer, ctx.shown, ctx.guide(), ctx.dotRadius()) : pointer;
}

// The measurement under way. Its moving end is held in canvas pixels and snapped as it is read, so it follows a
// zoom, a change of guide and a toggle of snapping without a pointer move ([UI-98e]); the anchor stays where it was
// clicked, and the distance reads as it did then, rounded up ([UI-98f], [SCALE-15]). Ending it, its click's double
// click does nothing more ([UI-98i]).
function rulerMode(measure: RulerMeasure): Mode {
  return {
    absorbsDoubleClick: true,

    click: (ctx, clicked, { shift }) => ({ ...clearSelectionOnMiss(ctx, entryUnder(ctx, clicked), shift), done: true }),

    hover: (ctx, at) => rulerMode({ ...measure, screen: worldToScreen(ctx.view, at.world.x, at.world.y) }),

    overlay(ctx) {
      const { from, screen, reading } = measure;
      const to = measuredEnd(ctx, screenToWorld(ctx.view, screen.x, screen.y));

      return { ruler: { from, to, text: lengthText(rulerDistance(from, to), reading, "up"), step: stepLine(reading.cell, reading.scale) } };
    },
  };
}

// The anchor is fixed under the guide in force before the click clears the selection ([UI-98e]), and what lies under
// it decides how the measurement reads ([SCALE-11] to [SCALE-13]).
function startMeasure(ctx: ToolContext, clicked: Point, shift: boolean): ToolOutcome {
  const from = measuredEnd(ctx, clicked);
  const reading = rulerReading(from, ctx.shown, ctx.scales);
  const measuring = rulerMode({ from, screen: worldToScreen(ctx.view, clicked.x, clicked.y), reading });

  return { ...clearSelectionOnMiss(ctx, entryUnder(ctx, clicked), shift), mode: measuring };
}

export const RULER_TOOL: ToolBehavior = {
  name: "ruler",
  key: { code: "KeyZ", label: "Z", refusesShift: true },
  oneShot: true,
  click: (ctx, at, { shift }) => startMeasure(ctx, at, shift),
};
