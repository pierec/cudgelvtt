// The rules that tie the chamber's pieces together, each named after its behavior. Only the chamber installs them.

import { presenceNoticeOf } from "../domain/presence-notices";
import { skullNoticesOf } from "../domain/skull-notices";
import type { PlayfulNotice } from "../domain/skull-notices";
import type { SkullSound } from "../domain/skull-sound";
import type { OpApplied, PresenceChanged, Refused, SnapshotApplied } from "./events";
import type { Naming } from "./naming.svelte";
import type { Notice, Notices } from "./notices.svelte";
import { refusalMessage } from "./refusals";
import type { Signal } from "./signal";

export interface Wiring {
  refused: Signal<Refused>;
  presence: Signal<PresenceChanged>;
  opApplied: Signal<OpApplied>;
  snapshot: Signal<SnapshotApplied>;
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

export function installWiring(wiring: Wiring): void {
  refusalLeavesNotice(wiring);
  presenceLeavesPlayfulNotice(wiring);
  skullToggleLeavesPlayfulNotice(wiring);
  snapshotNamesLostSoulOnEntry(wiring);
}
