// Brief marks on what an op just changed: a halo around updated objects, a fade-in of added ones, a slide of
// moved ones from where they were, and a fading ghost of deleted ones.

import { appliedOps } from "../domain/batch";
import { type Objects, worldAnchor } from "../domain/geometry";
import type { ObjectPatch, OpEvent, Point } from "../domain/wire";
import type { RenderItem } from "./layout";

export type Strength = "full" | "own";

interface Fade {
  duration: number;
  peak: number;
}

export const HALO_FADES: Record<Strength, Fade> = {
  full: { duration: 1200, peak: 0.8 },
  own: { duration: 600, peak: 0.35 },
};

export const GHOST_FADES: Record<Strength, Fade> = {
  full: { duration: 800, peak: 0.5 },
  own: { duration: 500, peak: 0.25 },
};

export const APPEAR_DURATION = 400;
export const SLIDE_DURATION = 300;

interface Timed {
  start: number;
  duration: number;
}

interface Mark extends Timed {
  peak: number;
}

interface Slide extends Timed {
  offset: Point;
}

export interface Ghost {
  item: RenderItem;
  alpha: number;
}

// What to draw this frame. `halos` and `opacity` map object ids to an alpha; `offsets` to how far from its
// place an object is still drawn.
export interface LiveHighlights {
  halos: Map<string, number>;
  opacity: Map<string, number>;
  offsets: Map<string, Point>;
  ghosts: Ghost[];
}

export interface Highlights {
  mark(id: string, strength: Strength, now: number): void;
  appear(id: string, now: number): void;
  slide(id: string, offset: Point, now: number): void;
  ghost(item: RenderItem, strength: Strength, now: number): void;
  reset(): void;
  live(now: number): LiveHighlights;
}

export interface Changes {
  changed: string[];
  removed: string[];
}

// How far along a timed effect is, from 0 to 1; undefined once it is over.
function progress(timed: Timed, now: number): number | undefined {
  const elapsed = now - timed.start;
  return elapsed >= timed.duration ? undefined : Math.max(0, elapsed) / timed.duration;
}

// Ease-out: strong at first, settling gently; undefined once the fade is over.
export function fadeAlpha(fade: Fade, elapsed: number): number | undefined {
  const t = progress({ start: 0, duration: fade.duration }, elapsed);
  return t === undefined ? undefined : fade.peak * (1 - t) * (1 - t);
}

// The reverse of a fade: from nothing to fully there, quickly at first.
export function appearAlpha(elapsed: number): number | undefined {
  const t = progress({ start: 0, duration: APPEAR_DURATION }, elapsed);
  return t === undefined ? undefined : 1 - (1 - t) * (1 - t);
}

// The share of a slide's offset still left to travel, decelerating into place.
export function slideRemaining(elapsed: number): number | undefined {
  const t = progress({ start: 0, duration: SLIDE_DURATION }, elapsed);
  return t === undefined ? undefined : (1 - t) ** 3;
}

// The objects an op event left changed, every op of a batch counted, and those it removed, given the ids before it
// and the objects after.
export function changesOf(event: OpEvent, before: Iterable<string>, after: Objects): Changes {
  const touched = appliedOps(event).flatMap(({ op, effects }) => {
    const target = op.type === "add" ? [op.object.id] : op.type === "update" ? [op.id] : [];

    return [...target, ...effects.map((effect) => effect.id)];
  });

  return {
    changed: [...new Set(touched)].filter((id) => after.has(id)),
    removed: [...before].filter((id) => !after.has(id)),
  };
}

// From where an object now is back to where it was in the world, when a patch only moved it; undefined otherwise.
// The anchor before the op is resolved against the objects before it, the anchor after against the objects after.
export function moveOffset(id: string, patch: ObjectPatch, before: Objects, after: Objects): Point | undefined {
  const previous = before.get(id);
  const current = after.get(id);
  const moves = patch.x !== undefined || patch.y !== undefined || patch.parent !== undefined;

  if (!previous || !current || !moves || patch.w !== undefined || patch.h !== undefined) {
    return undefined;
  }

  const from = worldAnchor(previous, before);
  const to = worldAnchor(current, after);
  const offset = { x: from.x - to.x, y: from.y - to.y };

  return offset.x === 0 && offset.y === 0 ? undefined : offset;
}

export function createHighlights(): Highlights {
  const halos = new Map<string, Mark>();
  const appearing = new Map<string, Timed>();
  const slides = new Map<string, Slide>();
  const ghosts: (Mark & { item: RenderItem })[] = [];

  function forget(id: string): void {
    halos.delete(id);
    appearing.delete(id);
    slides.delete(id);
  }

  return {
    mark(id, strength, now) {
      const fade = HALO_FADES[strength];
      halos.set(id, { start: now, duration: fade.duration, peak: fade.peak });
    },

    appear(id, now) {
      appearing.set(id, { start: now, duration: APPEAR_DURATION });
    },

    slide(id, offset, now) {
      slides.set(id, { start: now, duration: SLIDE_DURATION, offset });
    },

    ghost(item, strength, now) {
      const fade = GHOST_FADES[strength];
      forget(item.id);
      ghosts.push({ item, start: now, duration: fade.duration, peak: fade.peak });
    },

    reset() {
      halos.clear();
      appearing.clear();
      slides.clear();
      ghosts.length = 0;
    },

    live(now) {
      const live: LiveHighlights = { halos: new Map(), opacity: new Map(), offsets: new Map(), ghosts: [] };

      for (const [id, mark] of halos) {
        const alpha = fadeAlpha(mark, now - mark.start);
        if (alpha === undefined) {
          halos.delete(id);
        } else {
          live.halos.set(id, alpha);
        }
      }

      for (const [id, timed] of appearing) {
        const alpha = appearAlpha(now - timed.start);
        if (alpha === undefined) {
          appearing.delete(id);
        } else {
          live.opacity.set(id, alpha);
        }
      }

      for (const [id, slide] of slides) {
        const remaining = slideRemaining(now - slide.start);
        if (remaining === undefined) {
          slides.delete(id);
        } else {
          live.offsets.set(id, { x: slide.offset.x * remaining, y: slide.offset.y * remaining });
        }
      }

      for (let index = ghosts.length - 1; index >= 0; index--) {
        const ghost = ghosts[index]!;
        const alpha = fadeAlpha(ghost, now - ghost.start);
        if (alpha === undefined) {
          ghosts.splice(index, 1);
        } else {
          live.ghosts.unshift({ item: ghost.item, alpha });
        }
      }

      return live;
    },
  };
}

export function isIdle(live: LiveHighlights): boolean {
  return live.halos.size === 0 && live.opacity.size === 0 && live.offsets.size === 0 && live.ghosts.length === 0;
}
