// Brief fading marks on what an op just changed: a halo around added or updated objects, a ghost of deleted ones.

import type { Objects } from "../domain/geometry";
import type { OpEvent } from "../domain/wire";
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

interface Mark {
  start: number;
  fade: Fade;
}

export interface Halo {
  id: string;
  alpha: number;
}

export interface Ghost {
  item: RenderItem;
  alpha: number;
}

export interface LiveHighlights {
  halos: Halo[];
  ghosts: Ghost[];
}

export interface Highlights {
  mark(id: string, strength: Strength, now: number): void;
  ghost(item: RenderItem, strength: Strength, now: number): void;
  reset(): void;
  live(now: number): LiveHighlights;
}

export interface Changes {
  changed: string[];
  removed: string[];
}

// Ease-out: bright at first, settling gently; undefined once the fade is over.
export function fadeAlpha(fade: Fade, elapsed: number): number | undefined {
  if (elapsed >= fade.duration) {
    return undefined;
  }

  const remaining = 1 - Math.max(0, elapsed) / fade.duration;
  return fade.peak * remaining * remaining;
}

// The objects an op event left changed, and those it removed, given the ids before it and the objects after.
export function changesOf(event: OpEvent, before: Iterable<string>, after: Objects): Changes {
  const touched = event.effects.map((effect) => effect.id);
  if (event.op.type === "add") {
    touched.push(event.op.object.id);
  } else if (event.op.type === "update") {
    touched.push(event.op.id);
  }

  return {
    changed: [...new Set(touched)].filter((id) => after.has(id)),
    removed: [...before].filter((id) => !after.has(id)),
  };
}

export function createHighlights(): Highlights {
  const halos = new Map<string, Mark>();
  const ghosts: (Mark & { item: RenderItem })[] = [];

  return {
    mark(id, strength, now) {
      halos.set(id, { start: now, fade: HALO_FADES[strength] });
    },

    ghost(item, strength, now) {
      halos.delete(item.id);
      ghosts.push({ item, start: now, fade: GHOST_FADES[strength] });
    },

    reset() {
      halos.clear();
      ghosts.length = 0;
    },

    live(now) {
      const live: LiveHighlights = { halos: [], ghosts: [] };

      for (const [id, mark] of halos) {
        const alpha = fadeAlpha(mark.fade, now - mark.start);
        if (alpha === undefined) {
          halos.delete(id);
        } else {
          live.halos.push({ id, alpha });
        }
      }

      for (let index = ghosts.length - 1; index >= 0; index--) {
        const ghost = ghosts[index]!;
        const alpha = fadeAlpha(ghost.fade, now - ghost.start);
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
