// The notices announcing other members joining, leaving and renaming ([PRES-8] to [PRES-8d]), their messages
// picked at random from built-in lists.

import type { Peer, Presence, PresenceStatus } from "./wire";

export interface PresenceNotice {
  status: PresenceStatus;
  name: string;
  text: string;
}

type Message = (name: string) => string;
type RenameMessage = (old: string, name: string) => string;

export const JOIN_MESSAGES: readonly Message[] = [
  (name) => `${name} joined the fray`,
  (name) => `${name} swoops in`,
  (name) => `${name} wonders how to leave this chickenshit outfit`,
  (name) => `${name} appeared out of nowhere`,
  (name) => `${name} stumbled in`,
  (name) => `${name} lives again!`,
  (name) => `${name} kicked the door open`,
  (name) => `${name} rolled for initiative`,
  (name) => `${name} crawled out of the dungeon`,
  (name) => `${name} smells of tavern ale`,
];

export const LEAVE_MESSAGES: readonly Message[] = [
  (name) => `${name} had enough`,
  (name) => `${name} took too much psychic damage`,
  (name) => `${name} vanished`,
  (name) => `${name}'s left, baby`,
  (name) => `${name} failed a death save`,
  (name) => `${name} fled the scene`,
  (name) => `${name} was eaten by a grue`,
  (name) => `${name} went to look for snacks`,
];

export const RENAME_MESSAGES: readonly RenameMessage[] = [
  (old, name) => `${old} shall henceforth be known as ${name}`,
  (old, name) => `${old} drank a strange potion and became ${name}`,
  (old, name) => `${old} is now ${name}, for reasons`,
  (old, name) => `${old} put on a fake moustache: meet ${name}`,
  (old, name) => `${old} was polymorphed into ${name}`,
  (old, name) => `${old} took a new name in the dark: ${name}`,
];

function pick<T>(messages: readonly T[], random: () => number): T {
  return messages[Math.min(messages.length - 1, Math.floor(random() * messages.length))]!;
}

// The notice a presence event brings, read against the roster before the event applies to it: nothing for the
// member's own events, for a join of someone already present, or for a leave or rename of someone not present.
export function presenceNoticeOf(roster: readonly Peer[], ownClientId: string, presence: Presence, random: () => number = Math.random): PresenceNotice | null {
  if (presence.client_id === ownClientId) {
    return null;
  }

  const known = roster.find((peer) => peer.client_id === presence.client_id);

  switch (presence.status) {
    case "join":
      return known ? null : { status: "join", name: presence.name, text: pick(JOIN_MESSAGES, random)(presence.name) };
    case "leave":
      return known ? { status: "leave", name: known.name, text: pick(LEAVE_MESSAGES, random)(known.name) } : null;
    case "rename":
      if (!known || known.name === presence.name) {
        return null;
      }
      return { status: "rename", name: presence.name, text: pick(RENAME_MESSAGES, random)(known.name, presence.name) };
  }
}
