// The select tool: a press edits what it grabs or draws a marquee, a click selects, and a double click edits a
// polygon's vertices, a line's bends or a note's text.

import { MIN_POLYGON_POINTS, anchorKeepingUpdates, polygonVertices, reshapedPolygon } from "../domain/geometry";
import { withBends } from "../domain/lines";
import type { LineProps, Point } from "../domain/wire";
import { updateOf } from "../domain/wire";
import { noteCaretAt } from "../render/note-caret";
import { selectAt } from "./clicks";
import type { ToolContext } from "./context";
import { entryUnder, lineBendUnder, polygonHandleUnder, resizeHandleUnder } from "./handles";
import { selectGesture } from "./select-gestures";
import type { ToolBehavior } from "./tool";

function clickToSelect(ctx: ToolContext, point: Point, shift: boolean): void {
  if (!resizeHandleUnder(ctx, point) && !polygonHandleUnder(ctx, point)) {
    selectAt(ctx, point, shift, true);
  }
}

// Double-clicking a vertex handle of the selected polygon removes that vertex, keeping at least three; children stay put in the world ([UI-28c], [ROOM-7b]).
function removePolygonVertex(ctx: ToolContext, point: Point): boolean {
  const handle = polygonHandleUnder(ctx, point);
  if (!handle || handle.edge) {
    return false;
  }

  const vertices = polygonVertices(handle.object, ctx.shown);
  const values = vertices.length > MIN_POLYGON_POINTS ? reshapedPolygon(handle.object, vertices.filter((_, index) => index !== handle.index), ctx.shown) : null;

  if (values) {
    ctx.submit([updateOf(handle.object, values), ...anchorKeepingUpdates(handle.object, values, ctx.shown)]);
  }

  return true;
}

// Double-clicking a bend handle of the selected line removes that bend ([UI-55]).
function removeLineBend(ctx: ToolContext, point: Point): boolean {
  const handle = lineBendUnder(ctx, point);
  if (!handle || handle.insert) {
    return false;
  }

  const props = handle.line.props as LineProps;
  const bends = (props.bends ?? []).filter((_, index) => index !== handle.index);
  ctx.submit([updateOf(handle.line, { props: withBends(props, bends) })]);

  return true;
}

// A double click with the select tool removes a polygon vertex ([UI-28c]) or a line's bend ([UI-55]), or opens a note's
// page with the caret where the drawn text was clicked ([UI-46h], [UI-46i]).
function doubleClickToSelect(ctx: ToolContext, at: Point): void {
  if (removePolygonVertex(ctx, at) || removeLineBend(ctx, at)) {
    return;
  }

  const hit = entryUnder(ctx, at);
  const object = hit ? ctx.shown.get(hit.id) : undefined;
  const item = hit ? ctx.entryOf(hit.id) : undefined;

  if (hit?.kind === "note" && object?.kind === "note" && item?.kind === "note") {
    ctx.requestNote(hit.id, noteCaretAt(item, object, ctx.shown, at));
  }
}

export const SELECT_TOOL: ToolBehavior = {
  name: "select",
  key: { code: "Digit2", label: "2" },
  oneShot: false,
  press: (ctx, at) => selectGesture(ctx, at.world),

  click(ctx, at, { shift }) {
    clickToSelect(ctx, at, shift);
    return null;
  },

  doubleClick: doubleClickToSelect,
};
