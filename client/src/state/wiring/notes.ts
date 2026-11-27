// The rules that open, end or drop the note edit, and the request that a note's text field take the focus.

import type { Unsubscribe } from "../emitter";
import type { Wiring } from "./index";

// A note a tool places or double-clicks opens its page ([UI-24b], [UI-46h]).
function toolRequestOpensNote({ interaction, notes }: Wiring): Unsubscribe {
  return interaction.noteRequested.on(({ id, caret }) => notes.request(id, caret));
}

// A selection that is not the note alone ends its edit ([UI-4b]).
function selectionElsewhereEndsNoteEdit({ selection, notes }: Wiring): Unsubscribe {
  return selection.changed.on(({ ids }) => notes.finishUnlessOnly(ids));
}

// A non-empty selection that is not the requested note alone drops the request that its text field take the focus
// ([UI-24b], [UI-42c]).
function selectionElsewhereDropsNoteRequest({ selection, notes }: Wiring): Unsubscribe {
  return selection.changed.on(({ ids }) => notes.cancelRequestUnlessFor(ids));
}

// An edit whose note the board no longer shows ends and sends nothing ([UI-42g]).
function vanishedNoteEndsEdit({ board, notes }: Wiring): Unsubscribe {
  return board.changed.on(({ shown }) => notes.dropIfGone(shown));
}

// Changing tool ends the note edit ([UI-4b]) and drops the request that a note's text field take the focus.
function toolChangeEndsNoteEdit({ interaction, notes }: Wiring): Unsubscribe {
  return interaction.toolChanged.on(() => {
    notes.finish();
    notes.cancelRequest();
  });
}

// A press on the board ends the note edit ([UI-4b]) before the press acts.
function pressEndsNoteEdit({ interaction, notes }: Wiring): Unsubscribe {
  return interaction.pressed.on(() => notes.finish());
}

export function noteRules(wiring: Wiring): Unsubscribe[] {
  return [
    toolRequestOpensNote(wiring),
    selectionElsewhereEndsNoteEdit(wiring),
    selectionElsewhereDropsNoteRequest(wiring),
    vanishedNoteEndsEdit(wiring),
    toolChangeEndsNoteEdit(wiring),
    pressEndsNoteEdit(wiring),
  ];
}
