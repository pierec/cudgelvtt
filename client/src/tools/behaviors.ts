// Every tool's definition.

import { BECKON_TOOL } from "./beckon";
import type { Tool } from "./context";
import { FRAME_TOOL } from "./frame";
import { HEX_TOOL } from "./hex";
import { LINE_TOOL } from "./line";
import { NOTE_TOOL } from "./note";
import { PAN_TOOL } from "./pan";
import { POI_TOOL } from "./poi";
import { ROOM_TOOL } from "./room";
import { RULER_TOOL } from "./ruler";
import { SELECT_TOOL } from "./select";
import type { ToolBehavior } from "./tool";

export const TOOL_BEHAVIORS: Readonly<Record<Tool, ToolBehavior>> = {
  pan: PAN_TOOL,
  select: SELECT_TOOL,
  room: ROOM_TOOL,
  hex: HEX_TOOL,
  poi: POI_TOOL,
  note: NOTE_TOOL,
  line: LINE_TOOL,
  frame: FRAME_TOOL,
  beckon: BECKON_TOOL,
  ruler: RULER_TOOL,
};
