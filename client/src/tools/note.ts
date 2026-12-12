// The note tool: a click places a note and opens its page.

import { SQUARE_GUIDE, dropPatch, gridPoint } from "../domain/geometry";
import { newNote } from "../domain/model";
import { newId } from "../domain/sync";
import type { NewObject, Point } from "../domain/wire";
import { place, selectWithTool } from "./clicks";
import type { ToolContext } from "./context";
import { entryUnder } from "./handles";
import type { ToolBehavior } from "./tool";

function placeNoteOrSelect(ctx: ToolContext, clicked: Point, shift: boolean): void {
  if (entryUnder(ctx, clicked)?.kind === "note") {
    selectWithTool(ctx, clicked, shift);
    return;
  }

  const at = gridPoint(clicked, ctx.grid());
  const note = newNote(newId(), at.x, at.y);
  const placed = { ...note, ...dropPatch(note, at, ctx.shown) } as NewObject;

  place(ctx, placed);
  ctx.toolDone();
  ctx.requestNote(placed.id);
}

export const NOTE_TOOL: ToolBehavior = {
  name: "note",
  key: { code: "KeyW", label: "W" },
  oneShot: true,

  click(ctx, at, { shift }) {
    placeNoteOrSelect(ctx, at, shift);
    return null;
  },

  guide: () => SQUARE_GUIDE,
};
