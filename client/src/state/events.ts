// What the chamber announces to the rules that wire its pieces together, beyond what `Sync` and `Board` announce.

import type { Tool } from "./chamber.svelte";

// The member chose `tool`, announced before the chamber switches to it. `Interaction` will emit it once it is extracted.
export interface ToolChanged {
  tool: Tool;
}
