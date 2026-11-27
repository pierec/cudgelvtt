// The rule that lights another member's beckon on this board ([BECKON-9], [BECKON-10c]).

import type { Unsubscribe } from "../emitter";
import type { Wiring } from "./index";

function beckonLightsTarget({ beckoned, board, beckons }: Wiring): Unsubscribe {
  return beckoned.on(({ name, target }) => beckons.light(name, target, false, board.shown));
}

export function beckonRules(wiring: Wiring): Unsubscribe[] {
  return [beckonLightsTarget(wiring)];
}
