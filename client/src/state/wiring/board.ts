// The rules that change what the board shows.

import type { Wiring } from "./index";

// A settled op drops the preview that awaited it alone, and the gesture under way restates its own preview over the
// board as it then shows ([SYNC-7b]).
function settledOpDropsItsPreview({ settled, board }: Wiring): void {
  settled.on(({ op }) => board.settle(op.op_id));
}

export function boardRules(wiring: Wiring): void {
  settledOpDropsItsPreview(wiring);
}
