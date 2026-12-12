// What clicks with several tools share: selecting what a click hits, placing an object, and clearing the selection on
// a miss.

import type { NewObject, Point } from "../domain/wire";
import type { RenderItem } from "../render/layout";
import type { ToolContext } from "./context";
import { entryUnder, selectableUnder } from "./handles";

// Adds `object`, shown where it lands until its `add` is echoed or refused, and selected from the click.
export function place(ctx: ToolContext, object: NewObject): void {
  ctx.submit([{ type: "add", object }]);
}

// A click selects the object it hits, or nothing; with Shift held it adds the object to the selection or removes it
// ([UI-7], [UI-7d]). The select tool also hits a frame through its empty interior ([FRAME-11b]); a placing tool does
// not, so it places there ([FRAME-12]).
export function selectAt(ctx: ToolContext, point: Point, shift: boolean, interiors = false): boolean {
  const hit = interiors ? selectableUnder(ctx, point) : entryUnder(ctx, point);

  if (!hit) {
    if (!shift) {
      ctx.select([]);
    }
  } else if (!shift) {
    ctx.select([hit.id]);
  } else {
    ctx.toggle(hit.id);
  }

  return hit !== undefined;
}

export function selectWithTool(ctx: ToolContext, point: Point, shift: boolean): void {
  if (selectAt(ctx, point, shift)) {
    ctx.toolDone();
  }
}

export function clearSelectionOnMiss(ctx: ToolContext, hit: RenderItem | undefined, shift: boolean): void {
  if (!shift && ctx.selection.length > 0 && (!hit || !ctx.selection.includes(hit.id))) {
    ctx.select([]);
  }
}
