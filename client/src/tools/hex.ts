// The hex tool: a click places a hex on the tool's lattice.

import { dropPatch } from "../domain/geometry";
import { hexToolGuide, newHex } from "../domain/model";
import { newId } from "../domain/sync";
import type { NewObject, Point } from "../domain/wire";
import { place, selectWithTool } from "./clicks";
import type { ToolContext } from "./context";
import { entryUnder } from "./handles";
import type { ToolBehavior } from "./tool";

function clickHexTool(ctx: ToolContext, clicked: Point, shift: boolean): void {
  if (entryUnder(ctx, clicked)?.kind === "hex") {
    selectWithTool(ctx, clicked, shift);
    return;
  }

  const hex = newHex(newId(), clicked, ctx.toolStyle());
  place(ctx, { ...hex, ...dropPatch(hex, hex, ctx.shown, ctx.grid()) } as NewObject);
  ctx.toolDone();
}

export const HEX_TOOL: ToolBehavior = {
  name: "hex",
  key: { code: "Digit4", label: "4" },
  oneShot: true,
  inspects: "hex",

  click(ctx, at, { shift }) {
    clickHexTool(ctx, at, shift);
    return null;
  },

  guide: (ctx) => hexToolGuide(ctx.toolStyle()),
};
