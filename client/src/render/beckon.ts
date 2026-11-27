// A beckon on the board: the world box an object is drawn in, which a beckon sends ([BECKON-2]), and how each light
// pulses: the changed-object halo, looped from the moment it was lit.

import type { BeckonTarget, Point } from "../domain/wire";
import { fadeAlpha, HALO_FADES } from "./animation/curves";
import type { RenderItem } from "./layout";

// What a beckon target looks like at one moment: the halo alpha of each lit object by id, and each lit point with its
// halo alpha.
export interface BeckonGlow {
  halos: ReadonlyMap<string, number>;
  spots: readonly (Point & { halo: number })[];
}

export const NO_GLOW: BeckonGlow = Object.freeze({ halos: new Map<string, number>(), spots: Object.freeze([]) });

// The upright world box around what is drawn of `item`: a line's drawn path, or anything else's corners.
export function drawnTarget(item: RenderItem): BeckonTarget {
  const points = item.kind === "line" ? item.path : item.corners;
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);

  return { id: item.id, x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

// The changed-object halo's fade, starting again each time it ends, for a light lit at `since`.
export function pulse(since: number, now: number): number {
  const { duration, peak } = HALO_FADES.full;
  const elapsed = Math.max(0, now - since);

  return fadeAlpha(peak, (elapsed % duration) / duration);
}

export function beckonGlow(lights: readonly { target: BeckonTarget; since: number }[], now: number): BeckonGlow {
  if (lights.length === 0) {
    return NO_GLOW;
  }

  const halos = new Map<string, number>();
  const spots: (Point & { halo: number })[] = [];

  for (const { target, since } of lights) {
    const halo = pulse(since, now);

    if (target.id === undefined) {
      spots.push({ x: target.x, y: target.y, halo });
    } else {
      halos.set(target.id, Math.max(halos.get(target.id) ?? 0, halo));
    }
  }

  return { halos, spots };
}
