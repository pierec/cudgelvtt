// The rules that leave notices, and the skull's clip with its playful notice.

import { beckonSubject, receivedBeckonText } from "../../domain/beckon";
import { presenceNoticeOf } from "../../domain/presence-notices";
import { skullNoticesOf } from "../../domain/skull-notices";
import { refusalMessage } from "../refusals";
import type { Unsubscribe } from "../emitter";
import type { Wiring } from "./index";

// Every refused op or upload leaves a notice for a while ([UI-11], [MEM-2]), and so does an undo or redo step that is
// discarded, which carries its own message ([UNDO-14], [UNDO-14b]).
function refusalLeavesNotice({ refused, notices }: Wiring): Unsubscribe {
  return refused.on(({ code, message }) => notices.add({ code, message: message ?? refusalMessage(code) }));
}

// A member joining, leaving or renaming leaves a playful notice, read against the roster before the change
// ([PRES-8], [PRES-8b], [PRES-8c], [PRES-8e]).
function presenceLeavesPlayfulNotice({ presence, playful }: Wiring): Unsubscribe {
  return presence.on(({ presence: change, peersBefore, clientId }) => {
    const notice = presenceNoticeOf(peersBefore, clientId, change);
    if (notice) {
      playful.add(notice);
    }
  });
}

// A skull toggle leaves a playful notice and plays the clip, once per toggle ([SKULL-10], [SKULL-15]).
function skullToggleLeavesPlayfulNotice({ opApplied, playful, sound }: Wiring): Unsubscribe {
  return opApplied.on(({ event, peers }) => {
    for (const notice of skullNoticesOf(peers, event)) {
      playful.add(notice);
      sound.play();
    }
  });
}

// Another member's beckon leaves a playful notice naming its target as this board knows it ([BECKON-9], [BECKON-10],
// [BECKON-10b]).
function beckonLeavesPlayfulNotice({ beckoned, board, playful }: Wiring): Unsubscribe {
  return beckoned.on(({ name, target }) => {
    playful.add({ status: "beckon", name, text: receivedBeckonText(name, beckonSubject(target, board.shown)), own: false, target });
  });
}

export function noticeRules(wiring: Wiring): Unsubscribe[] {
  return [refusalLeavesNotice(wiring), presenceLeavesPlayfulNotice(wiring), skullToggleLeavesPlayfulNotice(wiring), beckonLeavesPlayfulNotice(wiring)];
}
