// What the chamber announces to the rules that wire its pieces together; `Sync` will emit these once it is extracted.

import type { Objects } from "../domain/geometry";
import type { OpEvent, Peer, Presence } from "../domain/wire";

// `message`, when given, is what the member reads instead of the code's own words.
export interface Refused {
  code: string;
  message?: string;
}

// `peersBefore` is the roster before the presence applied to it; `clientId` is this seat's own.
export interface PresenceChanged {
  presence: Presence;
  peersBefore: readonly Peer[];
  clientId: string;
}

// `peers` is the roster at the op's arrival.
export interface OpApplied {
  event: OpEvent;
  before: Objects;
  after: Objects;
  own: boolean;
  peers: readonly Peer[];
}

// `ownName` is the name this seat holds once the snapshot applied.
export interface SnapshotApplied {
  ownName: string;
}
