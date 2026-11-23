// What an op asks the canvas to show briefly, as the policy decides it and the animator runs it.

import type { Point } from "../../domain/wire";
import type { RenderItem } from "../layout";

// An op of this seat's own, already previewed in place, is shown faintly; another member's in full.
export type Strength = "full" | "faint";

// `halo`: a glow around a changed object. `appear`: a new object fading in. `slide`: a moved object drawn `offset`
// away from its place, closing in. `ghost`: the outline of `item`, an object as it was, fading out.
export type Animation =
  | { kind: "halo"; id: string; strength: Strength }
  | { kind: "appear"; id: string }
  | { kind: "slide"; id: string; offset: Point }
  | { kind: "ghost"; item: RenderItem; strength: Strength };
