// The rules that change what the board shows.

import type { Unsubscribe } from "../emitter";
import type { Wiring } from "./index";

// A settled op drops the preview that awaited it alone, and the gesture under way restates its own preview over the
// board as it then shows ([SYNC-7b]).
function settledOpDropsItsPreview({ settled, board }: Wiring): Unsubscribe {
  return settled.on(({ op }) => board.settle(op.op_id));
}

export function boardRules(wiring: Wiring): Unsubscribe[] {
  return [settledOpDropsItsPreview(wiring)];
}
