// The hex tool: a click places a hex on the tool's lattice.

import { hexToolGuide, newHex } from "../domain/model";
import { newId } from "../domain/sync";
import type { Point } from "../domain/wire";
import { place, selectWithTool } from "./clicks";
import type { ToolContext, ToolOutcome } from "./context";
import { entryUnder } from "./handles";
import { landed } from "./landing";
import type { ToolBehavior } from "./tool";

function clickHexTool(ctx: ToolContext, clicked: Point, shift: boolean): ToolOutcome {
  if (entryUnder(ctx, clicked)?.kind === "hex") {
    return selectWithTool(ctx, clicked, shift);
  }

  const hex = newHex(newId(), clicked, ctx.toolStyle());

  return place(landed(ctx, hex, { grid: ctx.grid() }));
}

export const HEX_TOOL: ToolBehavior = {
  name: "hex",
  key: { code: "Digit4", label: "4" },
  oneShot: true,
  inspects: "hex",
  click: (ctx, at, { shift }) => clickHexTool(ctx, at, shift),
  guide: (ctx) => hexToolGuide(ctx.toolStyle()),
};
