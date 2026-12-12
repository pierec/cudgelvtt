// The ruler: a click starts a measurement and the next one ends it, both clearing the selection when they miss it.

import { clearSelectionOnMiss } from "./clicks";
import { entryUnder } from "./handles";
import type { ToolBehavior } from "./tool";

export const RULER_TOOL: ToolBehavior = {
  name: "ruler",
  key: { code: "KeyZ", label: "Z", refusesShift: true },
  oneShot: true,
  measures: true,

  click(ctx, at, { shift }) {
    clearSelectionOnMiss(ctx, entryUnder(ctx, at), shift);
    return null;
  },
};
