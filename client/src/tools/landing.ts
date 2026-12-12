// Parenting what a tool puts on the board by where it lands.

import { dropPatch } from "../domain/geometry";
import type { ContainerObject, NewObject, Point } from "../domain/wire";
import type { ToolContext } from "./context";

export interface Landing {
  // Where the object's anchor lands in the world; its own `x` and `y` by default.
  at?: Point;
  grid?: number;
  wallRoom?: ContainerObject | null;
}

// `object` as it lands on the board this seat shows, under the parent and at the position `dropPatch` gives it.
export function landed<T extends NewObject>(ctx: ToolContext, object: T, { at = { x: object.x, y: object.y }, grid = 0, wallRoom = null }: Landing = {}): T {
  return { ...object, ...dropPatch(object, at, ctx.shown, grid, wallRoom) };
}
