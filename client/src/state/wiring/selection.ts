// The rules that change the selection.

import type { Unsubscribe } from "../emitter";
import type { Wiring } from "./index";

// The selection keeps only what the board shows. A selected add that went away returns the selection it replaced
// ([UI-24n]); an echo adds nothing to the selection ([UI-24l], [UI-24m]).
function selectionKeepsOnlyShown({ board, selection }: Wiring): Unsubscribe {
  return board.changed.on(({ shown }) => selection.prune(shown));
}

// A refused, unsent or skipped add returns the selection its action replaced; a later selection by the member
// supersedes it ([UI-24n]).
function restoredSelectionOnSettle({ settled, selection }: Wiring): Unsubscribe {
  return settled.on(({ op, outcome }) => selection.settle(op, outcome));
}

export function selectionRules(wiring: Wiring): Unsubscribe[] {
  return [selectionKeepsOnlyShown(wiring), restoredSelectionOnSettle(wiring)];
}
