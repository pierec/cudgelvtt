// The rules that tie the chamber's pieces together, each named after its behavior. Only the chamber installs them.

import { appliedOps } from "../domain/batch";
import { presenceNoticeOf } from "../domain/presence-notices";
import { skullNoticesOf } from "../domain/skull-notices";
import type { PlayfulNotice } from "../domain/skull-notices";
import type { SkullSound } from "../domain/skull-sound";
import type { BoardChanged, OpApplied, PresenceChanged, Refused, Settled, SnapshotApplied } from "./events";
import type { Naming } from "./naming.svelte";
import type { Notice, Notices } from "./notices.svelte";
import { refusalMessage } from "./refusals";
import type { Selection } from "./selection.svelte";
import type { Signal } from "./signal";

// The note edit as the rules see it, until it is a piece of its own: the open edit, the note whose text field is to
// take the focus, and the calls that end the one and drop the other.
export interface NoteEditing {
  readonly noteEdit: { readonly id: string } | null;
  readonly noteFocus: string | null;
  finishNote(): void;
  cancelNoteRequest(): void;
}

export interface Wiring {
  refused: Signal<Refused>;
  presence: Signal<PresenceChanged>;
  opApplied: Signal<OpApplied>;
  settled: Signal<Settled>;
  snapshot: Signal<SnapshotApplied>;
  boardChanged: Signal<BoardChanged>;
  selection: Selection;
  notes: NoteEditing;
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

function isOnly(ids: readonly string[], id: string): boolean {
  return ids.length === 1 && ids[0] === id;
}

// A selection that is not the note alone ends its edit ([UI-4b]), and a non-empty one drops the request that another
// note's text field take the focus ([UI-24b], [UI-42c]).
function selectionElsewhereEndsNoteEdit({ selection, notes }: Wiring): void {
  selection.changed.on(({ ids }) => {
    if (notes.noteEdit && !isOnly(ids, notes.noteEdit.id)) {
      notes.finishNote();
    }

    if (notes.noteFocus !== null && ids.length > 0 && !isOnly(ids, notes.noteFocus)) {
      notes.cancelNoteRequest();
    }
  });
}

// The selection keeps only what the board shows.
function selectionKeepsOnlyShown({ boardChanged, selection }: Wiring): void {
  boardChanged.on(({ shown }) => selection.prune(shown));
}

// This seat's own echoed adds become the only selection ([UI-24b], [UI-34h], [UI-48e]); an op that settled without
// its echo selects nothing later.
function ownEchoedAddBecomesSelection({ opApplied, settled, selection }: Wiring): void {
  opApplied.on(({ event }) => selection.echoed(appliedOps(event)));
  settled.on(({ op }) => selection.forget(op));
}

export function installWiring(wiring: Wiring): void {
  refusalLeavesNotice(wiring);
  presenceLeavesPlayfulNotice(wiring);
  skullToggleLeavesPlayfulNotice(wiring);
  snapshotNamesLostSoulOnEntry(wiring);
  selectionElsewhereEndsNoteEdit(wiring);
  selectionKeepsOnlyShown(wiring);
  ownEchoedAddBecomesSelection(wiring);
}
