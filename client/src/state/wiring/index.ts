// The rules that tie the chamber's pieces together, each named after its behavior. A rule lives in the file of the
// piece it changes, so that file lists everything outside the piece that can change it. Only the chamber installs them,
// and each rule returns what ends its subscriptions, so that removing the wiring leaves no rule acting.

import type { PlayfulNotice } from "../../domain/skull-notices";
import type { SkullSound } from "../../domain/skull-sound";
import type { BeckonEvent } from "../../domain/wire";
import type { Beckons } from "../beckons.svelte";
import type { Board } from "../board.svelte";
import type { HeldNotes } from "../held-notes";
import type { Interaction } from "../interaction.svelte";
import type { Naming } from "../naming.svelte";
import type { NoteEditor } from "../note-editor.svelte";
import type { Notice, Notices } from "../notices.svelte";
import type { Selection } from "../selection.svelte";
import { unsubscribeAll } from "../emitter";
import type { Listenable, Unsubscribe } from "../emitter";
import type { OpApplied, PresenceChanged, Refused, Settled, SnapshotApplied } from "../sync.svelte";
import { beckonRules } from "./beckons";
import { boardRules } from "./board";
import { heldNoteRules } from "./held-notes";
import { namingRules } from "./naming";
import { noteRules } from "./notes";
import { noticeRules } from "./notices";
import { selectionRules } from "./selection";

export interface Wiring {
  refused: Listenable<Refused>;
  presence: Listenable<PresenceChanged>;
  opApplied: Listenable<OpApplied>;
  settled: Listenable<Settled>;
  snapshot: Listenable<SnapshotApplied>;
  beckoned: Listenable<BeckonEvent>;
  board: Pick<Board, "changed" | "opShown" | "settle" | "shown">;
  interaction: Pick<Interaction, "toolChanged" | "pressed" | "noteRequested">;
  selection: Pick<Selection, "changed" | "prune" | "settle">;
  notes: Pick<NoteEditor, "request" | "finish" | "cancelRequest" | "finishUnlessOnly" | "cancelRequestUnlessFor" | "dropIfGone">;
  heldNotes: Pick<HeldNotes, "release">;
  naming: Pick<Naming, "nameIfLostSoul">;
  notices: Pick<Notices<Notice>, "add">;
  playful: Pick<Notices<PlayfulNotice>, "add">;
  beckons: Pick<Beckons, "light">;
  sound: SkullSound;
}

// Installs every rule; the function it returns removes them all.
export function installWiring(wiring: Wiring): Unsubscribe {
  return unsubscribeAll([
    ...noticeRules(wiring),
    ...namingRules(wiring),
    ...selectionRules(wiring),
    ...noteRules(wiring),
    ...heldNoteRules(wiring),
    ...boardRules(wiring),
    ...beckonRules(wiring),
  ]);
}
