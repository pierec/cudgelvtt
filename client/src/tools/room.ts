// The room tool: a drag draws a room, and a click places one or starts a polygon.

import { SQUARE_GUIDE, dropPatch } from "../domain/geometry";
import { newClickedRoom, roomShapeOf } from "../domain/model";
import { newId } from "../domain/sync";
import type { NewObject, Point } from "../domain/wire";
import { place, selectWithTool } from "./clicks";
import type { ToolContext } from "./context";
import { boxGesture } from "./gestures";
import { entryUnder } from "./handles";
import { clickPolygonTool } from "./polygon";
import type { Drawing } from "./polygon";
import type { ToolBehavior } from "./tool";

// With the room tool, a click on an object selects it ([UI-24c]); on empty board it places a room of the tool's size
// centered on the click ([UI-60]), or set to `polygon`, starts one ([UI-27]).
function clickRoomTool(ctx: ToolContext, clicked: Point, shift: boolean): Drawing | null {
  if (roomShapeOf(ctx.toolStyle()) === "poly") {
    return clickPolygonTool(ctx, "room", clicked, shift, () => true);
  }

  if (entryUnder(ctx, clicked)) {
    selectWithTool(ctx, clicked, shift);
    return null;
  }

  const room = newClickedRoom(newId(), clicked, ctx.grid(), ctx.toolStyle());

  place(ctx, { ...room, ...dropPatch(room, { x: room.x, y: room.y }, ctx.shown) } as NewObject);
  ctx.toolDone();

  return null;
}

export const ROOM_TOOL: ToolBehavior = {
  name: "room",
  key: { code: "Digit3", label: "3" },
  oneShot: true,
  inspects: "room",
  press: (ctx, at) => boxGesture(ctx, "room", at.world),
  click: (ctx, at, { shift }) => clickRoomTool(ctx, at, shift),
  guide: () => SQUARE_GUIDE,
};
