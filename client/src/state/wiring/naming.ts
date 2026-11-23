// The rules that change this seat's naming flow.

import type { Wiring } from "./index";

// A snapshot that leaves this seat under a lost-soul name has it named ([UI-14], [UI-14b]).
function snapshotNamesLostSoulOnEntry({ snapshot, naming }: Wiring): void {
  snapshot.on(({ ownName }) => naming.nameIfLostSoul(ownName));
}

export function namingRules(wiring: Wiring): void {
  snapshotNamesLostSoulOnEntry(wiring);
}
