// The POI tool: a click places a POI or starts a polygon, and a drag draws a `rect` or `ellipse` POI.

import { SQUARE_GUIDE, dropPatch, gridPoint, snapPeriod, wallSnap } from "../domain/geometry";
import { newPoi, poiShapeOf } from "../domain/model";
import { newId } from "../domain/sync";
import type { NewObject, Point } from "../domain/wire";
import type { RenderItem } from "../render/layout";
import { place, selectWithTool } from "./clicks";
import type { ToolContext } from "./context";
import { boxGesture } from "./gestures";
import { entryUnder } from "./handles";
import { clickPolygonTool } from "./polygon";
import type { Drawing } from "./polygon";
import type { ToolBehavior } from "./tool";

const isPoi = (entry: RenderItem): boolean => entry.kind === "poi";

// With the POI tool, a click on a POI selects it; anywhere else it places a POI, or set to `polygon`, starts one
// ([UI-26b]).
function clickPoiTool(ctx: ToolContext, clicked: Point, shift: boolean): Drawing | null {
  if (poiShapeOf(ctx.toolStyle()) === "poly") {
    return clickPolygonTool(ctx, "poi", clicked, shift, isPoi);
  }

  placePoiOrSelect(ctx, clicked, shift);

  return null;
}

// A `point`, `rect` or `ellipse` POI lands on a room's wall within reach, or else on the half-grid ([UI-26], [UI-26c], [UI-26h]).
function placePoiOrSelect(ctx: ToolContext, clicked: Point, shift: boolean): void {
  const hit = entryUnder(ctx, clicked);
  if (hit && isPoi(hit)) {
    selectWithTool(ctx, clicked, shift);
    return;
  }

  const grid = ctx.grid();
  const wall = wallSnap(clicked, ctx.shown, grid);
  const center = wall?.point ?? gridPoint(clicked, snapPeriod("poi", grid));
  const poi = newPoi(newId(), center, ctx.toolStyle());

  place(ctx, { ...poi, ...dropPatch(poi, { x: poi.x, y: poi.y }, ctx.shown, 0, wall?.room ?? null) } as NewObject);
  ctx.toolDone();
}

export const POI_TOOL: ToolBehavior = {
  name: "POI",
  key: { code: "KeyQ", label: "Q" },
  oneShot: true,
  inspects: "poi",
  press: (ctx, at) => (poiShapeOf(ctx.toolStyle()) === "point" ? null : boxGesture(ctx, "poi", at.world)),
  click: (ctx, at, { shift }) => clickPoiTool(ctx, at, shift),
  guide: () => SQUARE_GUIDE,
};
