// The rules that tie the chamber's pieces together, each named after its behavior. Only the chamber installs them.

import { appliedOps } from "../domain/batch";
import { presenceNoticeOf } from "../domain/presence-notices";
import { skullNoticesOf } from "../domain/skull-notices";
import type { PlayfulNotice } from "../domain/skull-notices";
import type { SkullSound } from "../domain/skull-sound";
import type { Board } from "./board.svelte";
import type { Interaction } from "./interaction.svelte";
import type { Naming } from "./naming.svelte";
import type { NoteEditor } from "./note-editor.svelte";
import type { Notice, Notices } from "./notices.svelte";
import { refusalMessage } from "./refusals";
import type { Selection } from "./selection.svelte";
import type { Listenable } from "./signal";
import type { OpApplied, PresenceChanged, Refused, Settled, SnapshotApplied } from "./sync.svelte";

export interface Wiring {
  refused: Listenable<Refused>;
  presence: Listenable<PresenceChanged>;
  opApplied: Listenable<OpApplied>;
  settled: Listenable<Settled>;
  snapshot: Listenable<SnapshotApplied>;
  board: Pick<Board, "changed" | "opShown" | "settle">;
  interaction: Pick<Interaction, "toolChanged" | "pressed">;
  selection: Selection;
  notes: NoteEditor;
  naming: Naming;
  notices: Notices<Notice>;
  playful: Notices<PlayfulNotice>;
  sound: SkullSound;
}

// Every refused op or upload leaves a notice for a while ([UI-11], [MEM-2]), and so does an undo or redo step that is
// discarded, which carries its own message ([UNDO-14], [UNDO-14b]).
function refusalLeavesNotice({ refused, notices }: Wiring): void {
  refused.on(({ code, message }) => notices.add({ code, message: message ?? refusalMessage(code) }));
}

// A member joining, leaving or renaming leaves a playful notice, read against the roster before the change
// ([PRES-8], [PRES-8b], [PRES-8c], [PRES-8e]).
function presenceLeavesPlayfulNotice({ presence, playful }: Wiring): void {
  presence.on(({ presence: change, peersBefore, clientId }) => {
    const notice = presenceNoticeOf(peersBefore, clientId, change);
    if (notice) {
      playful.add(notice);
    }
  });
}

// A skull toggle leaves a playful notice and plays the clip, once per toggle ([SKULL-10], [SKULL-15]).
function skullToggleLeavesPlayfulNotice({ opApplied, playful, sound }: Wiring): void {
  opApplied.on(({ event, peers }) => {
    for (const notice of skullNoticesOf(peers, event)) {
      playful.add(notice);
      sound.play();
    }
  });
}

// A snapshot that leaves this seat under a lost-soul name has it named ([UI-14], [UI-14b]).
function snapshotNamesLostSoulOnEntry({ snapshot, naming }: Wiring): void {
  snapshot.on(({ ownName }) => naming.onEntry(ownName));
}

// A selection that is not the note alone ends its edit ([UI-4b]), and a non-empty one drops the request that another
// note's text field take the focus ([UI-24b], [UI-42c]).
function selectionElsewhereEndsNoteEdit({ selection, notes }: Wiring): void {
  selection.changed.on(({ ids }) => notes.selectionChanged(ids));
}

// The selection keeps only what the board shows.
function selectionKeepsOnlyShown({ board, selection }: Wiring): void {
  board.changed.on(({ shown }) => selection.prune(shown));
}

// An edit whose note the board no longer shows ends and sends nothing ([UI-42g]).
function vanishedNoteEndsEdit({ board, notes }: Wiring): void {
  board.changed.on(({ shown }) => notes.boardChanged(shown));
}

// Changing tool ends the note edit ([UI-4b]) and drops the request that a note's text field take the focus.
function toolChangeEndsNoteEdit({ interaction, notes }: Wiring): void {
  interaction.toolChanged.on(() => {
    notes.finish();
    notes.cancelRequest();
  });
}

// A press on the board ends the note edit ([UI-4b]) before the press acts.
function pressEndsNoteEdit({ interaction, notes }: Wiring): void {
  interaction.pressed.on(() => notes.finish());
}

// This seat's own echoed adds become the only selection ([UI-24b], [UI-34h], [UI-48e]); an op that settled without
// its echo selects nothing later. The echo is selected once the board shows the op, since selecting may end a note
// edit whose commit lays the board out again, after the board kept the layout from before the op for its animations.
function ownEchoedAddBecomesSelection({ board, settled, selection }: Wiring): void {
  board.opShown.on(({ event }) => selection.echoed(appliedOps(event)));
  settled.on(({ op }) => selection.forget(op));
}

// A settled op drops the preview that awaited it alone, and the gesture under way restates its own preview over the
// board as it then shows ([SYNC-7b]).
function settledOpDropsItsPreview({ settled, board }: Wiring): void {
  settled.on(({ op }) => board.settle(op.op_id));
}

export function installWiring(wiring: Wiring): void {
  refusalLeavesNotice(wiring);
  presenceLeavesPlayfulNotice(wiring);
  skullToggleLeavesPlayfulNotice(wiring);
  snapshotNamesLostSoulOnEntry(wiring);
  selectionElsewhereEndsNoteEdit(wiring);
  selectionKeepsOnlyShown(wiring);
  vanishedNoteEndsEdit(wiring);
  toolChangeEndsNoteEdit(wiring);
  pressEndsNoteEdit(wiring);
  settledOpDropsItsPreview(wiring);
  ownEchoedAddBecomesSelection(wiring);
}
