// How the running animations look at one moment: all the painter needs of them.

import type { Point } from "../../domain/wire";
import type { RenderItem } from "../layout";

// How one object is drawn differently: a halo of alpha `halo`, at `opacity`, `offset` world units from its place.
export interface ObjectLook {
  halo?: number;
  opacity?: number;
  offset?: Point;
}

export interface Ghost {
  item: RenderItem;
  alpha: number;
}

// `looks` by object id; `ghosts` in the order they started, the oldest painted first.
export interface AnimationLooks {
  looks: ReadonlyMap<string, ObjectLook>;
  ghosts: readonly Ghost[];
}

export const STILL: AnimationLooks = Object.freeze({ looks: new Map<string, ObjectLook>(), ghosts: Object.freeze([]) });
