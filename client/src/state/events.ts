// What the chamber announces to the rules that wire its pieces together, beyond what `Sync` announces.

import type { Objects } from "../domain/geometry";
import type { OpEvent } from "../domain/wire";
import type { RenderItem } from "../render/layout";
import type { Tool } from "./chamber.svelte";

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
