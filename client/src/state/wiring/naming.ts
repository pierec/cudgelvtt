// The rules that change this seat's naming flow.

import type { Unsubscribe } from "../emitter";
import type { Wiring } from "./index";

// A snapshot that leaves this seat under a lost-soul name has it named ([UI-14], [UI-14b]).
function snapshotNamesLostSoulOnEntry({ snapshot, naming }: Wiring): Unsubscribe {
  return snapshot.on(({ ownName }) => naming.nameIfLostSoul(ownName));
}

export function namingRules(wiring: Wiring): Unsubscribe[] {
  return [snapshotNamesLostSoulOnEntry(wiring)];
}
