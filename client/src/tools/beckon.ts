// The beckon tool: a click calls the other members' attention to where it lands.

import { pointTarget } from "../domain/beckon";
import type { Point } from "../domain/wire";
import { drawnTarget } from "../render/beckon";
import type { ToolContext, ToolOutcome } from "./context";
import { selectableUnder } from "./handles";
import type { ToolBehavior } from "./tool";

// A beckon calls attention to the object the select tool would hit, or to the world point clicked, and leaves the
// selection and the view as they are ([BECKON-1], [BECKON-1b], [BECKON-3]).
function beckonAt(ctx: ToolContext, clicked: Point): ToolOutcome {
  const hit = selectableUnder(ctx, clicked);

  ctx.beckon(hit ? drawnTarget(hit) : pointTarget(clicked));

  return { done: true };
}

export const BECKON_TOOL: ToolBehavior = {
  name: "beckon",
  key: { code: "KeyA", label: "A" },
  oneShot: true,
  click: (ctx, at) => beckonAt(ctx, at),
};
