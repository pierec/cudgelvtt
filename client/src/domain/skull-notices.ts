// Playful notices for applied skull toggles, phrased here so no message text travels on the wire ([SKULL-10], [SKULL-12]).

import { appliedOps } from "./batch";
import type { BeckonNotice } from "./beckon";
import type { PresenceNotice } from "./presence-notices";
import type { OpEvent, Peer } from "./wire";

export interface SkullNotice {
  name: string;
  text: string;
}

// The playful notice stream, in arrival order ([BECKON-13]).
export type PlayfulNotice = PresenceNotice | SkullNotice | BeckonNotice;

type Message = (name: string) => string;

export const SKULL_MESSAGES: readonly Message[] = [
  (name) => `${name} fondled the skull`,
  (name) => `${name} succumbed to the temptation of the skull`,
  (name) => `${name} heard the skull whispering`,
  (name) => `${name} made eye contact with the skull`,
  (name) => `${name} asked the skull for a favour`,
  (name) => `${name} could not resist the skull`,
  (name) => `${name} woke the skull`,
  (name) => `${name} paid the skull its due`,
  (name) => `${name} and the skull came to an understanding`,
  (name) => `${name} checked that the skull was still watching`,
];

function pick<T>(messages: readonly T[], random: () => number): T {
  return messages[Math.min(messages.length - 1, Math.floor(random() * messages.length))]!;
}

// One notice per applied toggle, naming the member the event's client id resolves to in the roster at arrival. The
// acting member is announced too; a toggle from a client with no peer has nobody to name ([SKULL-11], [SKULL-13],
// [SKULL-14]).
export function skullNoticesOf(roster: readonly Peer[], event: OpEvent, random: () => number = Math.random): SkullNotice[] {
  const actor = roster.find((peer) => peer.client_id === event.client_id)?.name;
  if (!actor) {
    return [];
  }

  const notices: SkullNotice[] = [];
  for (const { op } of appliedOps(event)) {
    if (op.type === "meta" && typeof op.patch.skull === "boolean") {
      notices.push({ name: actor, text: pick(SKULL_MESSAGES, random)(actor) });
    }
  }

  return notices;
}
