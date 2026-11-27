// The rules that release held note text.

import type { Unsubscribe } from "../emitter";
import type { Wiring } from "./index";

// Edits resume once the resync snapshot applies, so the note text held meanwhile is committed then ([SYNC-15f]).
function snapshotReleasesHeldNoteText({ snapshot, heldNotes }: Wiring): Unsubscribe {
  return snapshot.on(() => heldNotes.release());
}

export function heldNoteRules(wiring: Wiring): Unsubscribe[] {
  return [snapshotReleasesHeldNoteText(wiring)];
}
