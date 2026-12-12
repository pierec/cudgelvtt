// What defines a tool: its name and key, what a press, a click and a double click do with it, the grid guide what it
// places snaps to, and the options the inspector shows while it is active.

import type { GridGuide } from "../domain/geometry";
import type { Point } from "../domain/wire";
import type { Gesture, Modifiers, PointerAt, ToolContext } from "./context";
import type { Drawing } from "./polygon";

// The kinds whose options the inspector shows while their placing tool is active ([UI-33]).
export type InspectedKind = "room" | "hex" | "poi" | "line" | "frame";

export interface ToolKey {
  code: string;
  label: string;
  // Shift held with the key does not choose the tool ([UI-98b]).
  refusesShift?: boolean;
}

export interface ToolBehavior {
  // The tool as the toolbar and the help name it.
  name: string;
  key: ToolKey;
  // The select tool replaces the tool once its one-shot action is complete.
  oneShot: boolean;
  // A left press pans the view, following the pointer from the first pixel ([UI-67e]); one released in place is still
  // a click.
  pans?: boolean;
  // A click starts a measurement and the next one ends it ([UI-98c]).
  measures?: boolean;
  inspects?: InspectedKind;
  // The gesture a left press starts, if any.
  press?(ctx: ToolContext, at: PointerAt): Gesture | null;
  // What a click does while no polygon is being drawn; the polygon it starts, if any.
  click(ctx: ToolContext, at: Point, mods: Modifiers): Drawing | null;
  doubleClick?(ctx: ToolContext, at: Point): void;
  // The guide what the tool places snaps to; without one, the guide follows the selection.
  guide?(ctx: ToolContext): GridGuide;
}
