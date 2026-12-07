// The canvas's animations: the ops the board shows start them, and a snapshot or a hidden page clears them.

import type { Animator } from "../render/animation/animator";
import { animationsOf } from "../render/animation/policy";
import type { OpShown } from "../state/board.svelte";
import type { Listenable } from "../state/emitter";

export interface PageVisibility {
  readonly hidden: boolean;
  onHide(listener: () => void): () => void;
  onShow(listener: () => void): () => void;
}

export interface ShownOps {
  opShown: Listenable<OpShown>;
  reset: Listenable<void>;
}

export const documentVisibility: PageVisibility = {
  get hidden() {
    return document.hidden;
  },

  onHide(listener) {
    return onVisibility(listener, true);
  },

  onShow(listener) {
    return onVisibility(listener, false);
  },
};

function onVisibility(listener: () => void, hidden: boolean): () => void {
  const changed = (): void => {
    if (document.hidden === hidden) {
      listener();
    }
  };

  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
}

// A hidden page gets no animation frames, so animations would only pile up unstarted and all play on its return.
// Returns what stops the animating.
export function animateShownOps(board: ShownOps, animator: Animator, visibility: PageVisibility): () => void {
  const stops = [
    board.opShown.on((shown) => {
      if (!visibility.hidden) {
        animator.start(animationsOf(shown));
      }
    }),
    board.reset.on(() => animator.clear()),
    visibility.onHide(() => animator.clear()),
  ];

  return () => stops.forEach((stop) => stop());
}
