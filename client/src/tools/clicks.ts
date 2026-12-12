// What clicks with several tools share: selecting what a click hits, placing an object, and clearing the selection on
// a miss.

import type { NewObject, Point } from "../domain/wire";
import type { RenderItem } from "../render/layout";
import type { ToolContext, ToolOutcome } from "./context";
import { entryUnder, selectableUnder } from "./handles";

// Adds `object`, shown where it lands until its `add` is echoed or refused and selected from the click, which ends a
// one-shot tool's turn.
export function place(object: NewObject): ToolOutcome {
  return { ops: [{ type: "add", object }], done: true };
}

// A click selects the object it hits, or nothing; with Shift held it adds the object to the selection or removes it
// ([UI-7], [UI-7d]). The select tool also hits a frame through its empty interior ([FRAME-11b]); a placing tool does
// not, so it places there ([FRAME-12]).
export function selectAt(ctx: ToolContext, point: Point, shift: boolean, interiors = false): ToolOutcome {
  const hit = interiors ? selectableUnder(ctx, point) : entryUnder(ctx, point);

  return { select: selectionAfter(ctx.selection, hit, shift) };
}

// A click with a placing tool on an object selects it as the select tool would, which ends the tool's turn.
export function selectWithTool(ctx: ToolContext, point: Point, shift: boolean): ToolOutcome {
  const hit = entryUnder(ctx, point);

  return { select: selectionAfter(ctx.selection, hit, shift), done: hit !== undefined };
}

export function clearSelectionOnMiss(ctx: ToolContext, hit: RenderItem | undefined, shift: boolean): ToolOutcome {
  return !shift && ctx.selection.length > 0 && (!hit || !ctx.selection.includes(hit.id)) ? { select: [] } : {};
}

// The selection a click on `hit` leaves, or undefined when it leaves the selection alone.
function selectionAfter(selection: readonly string[], hit: RenderItem | undefined, shift: boolean): readonly string[] | undefined {
  if (!hit) {
    return shift ? undefined : [];
  }

  if (!shift) {
    return [hit.id];
  }

  return selection.includes(hit.id) ? selection.filter((id) => id !== hit.id) : [...selection, hit.id];
}
