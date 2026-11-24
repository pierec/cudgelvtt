// The rules that change the selection.

import { appliedOps } from "../../domain/batch";
import { unsubscribeAll } from "../signal";
import type { Unsubscribe } from "../signal";
import type { Wiring } from "./index";

// The selection keeps only what the board shows.
function selectionKeepsOnlyShown({ board, selection }: Wiring): Unsubscribe {
  return board.changed.on(({ shown }) => selection.prune(shown));
}

// This seat's own echoed adds become the only selection ([UI-5b], [UI-5c], [UI-24b], [UI-34h], [UI-48e]) unless the
// member changed the selection or made a newer adding action since ([UI-75] to [UI-75c]); an op that settled without
// its echo selects nothing later. The echo is selected once the board shows the op, since selecting may end a note
// edit whose commit lays the board out again, after the board kept the layout from before the op for its animations.
function ownEchoedAddBecomesSelection({ board, settled, selection }: Wiring): Unsubscribe {
  return unsubscribeAll([
    board.opShown.on(({ event }) => selection.selectEchoed(appliedOps(event))),
    settled.on(({ op }) => selection.forget(op)),
  ]);
}

export function selectionRules(wiring: Wiring): Unsubscribe[] {
  return [selectionKeepsOnlyShown(wiring), ownEchoedAddBecomesSelection(wiring)];
}
