// What the chamber announces to the rules that wire its pieces together; `Sync` will emit these once it is extracted.

import type { Objects } from "../domain/geometry";
import type { Outcome } from "../domain/history";
import type { OpEvent, Peer, Presence, SubmittedOp } from "../domain/wire";
import type { RenderItem } from "../render/layout";
import type { Tool } from "./chamber.svelte";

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

// An op this seat sent stopped pending: echoed, refused or never sent.
export interface Settled {
  op: SubmittedOp;
  outcome: Required<Outcome>;
}

// `ownName` is the name this seat holds once the snapshot applied.
export interface SnapshotApplied {
  ownName: string;
}

// An op as the board shows it: the objects `before` and `after` it, the render list laid out before it, and whether the
// op is this seat's own. `Board` will emit it once it is extracted.
export interface OpShown {
  event: OpEvent;
  before: Objects;
  after: Objects;
  renderListBefore: readonly RenderItem[];
  own: boolean;
}

// The board laid out again, showing `shown`. `Board` will emit it once it is extracted.
export interface BoardChanged {
  shown: Objects;
}

// The member chose `tool`, announced before the chamber switches to it. `Interaction` will emit it once it is extracted.
export interface ToolChanged {
  tool: Tool;
}
