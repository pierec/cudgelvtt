// Runs the animations ops start: how they restart, cancel and end over time, and how each looks at a moment.

import type { Animation } from "./animation";
import { APPEAR_DURATION, appearAlpha, fadeAlpha, GHOST_FADES, HALO_FADES, progress, SLIDE_DURATION, slideRemaining } from "./curves";
import { STILL } from "./frame";
import type { AnimationLooks, Ghost, ObjectLook } from "./frame";

// `frame` is how everything running looks at the tick's moment; `running` whether anything is left to animate.
export interface Tick {
  frame: AnimationLooks;
  running: boolean;
}

// The animator keeps one clock, the one `tick` is given: what `start` starts begins at the next tick.
//
// - An object has at most one animation of each kind, so starting one it already has restarts it; within one list,
//   order matters only between animations of the same kind on the same object, and the last one wins.
// - A ghost ends whatever its object had running, its fade-in included, before anything in its list starts, so a
//   ghost and the slide and halo that come with it start together in any order.
// - Ghosts never replace one another: an object can leave several, shown in the order they started.
// - An animation ends once its duration has passed.
//
// `onStart` is told whenever animations start, so a frame loop at rest can wake up.
export interface Animator {
  start(animations: readonly Animation[]): void;
  clear(): void;
  tick(now: number): Tick;
  onStart(listener: () => void): () => void;
}

interface Running {
  animation: Animation;
  start: number | undefined;
  duration: number;
}

const ENDED_BY_GHOST = ["halo", "appear", "slide"] as const;

const IDLE: Tick = Object.freeze({ frame: STILL, running: false });

function keyOf(kind: Animation["kind"], id: string): string {
  return `${kind} ${id}`;
}

function durationOf(animation: Animation): number {
  switch (animation.kind) {
    case "halo":
      return HALO_FADES[animation.strength].duration;
    case "ghost":
      return GHOST_FADES[animation.strength].duration;
    case "appear":
      return APPEAR_DURATION;
    case "slide":
      return SLIDE_DURATION;
  }
}

function lookOf(looks: Map<string, ObjectLook>, id: string): ObjectLook {
  let look = looks.get(id);
  if (!look) {
    look = {};
    looks.set(id, look);
  }

  return look;
}

function show(animation: Animation, t: number, looks: Map<string, ObjectLook>, ghosts: Ghost[]): void {
  switch (animation.kind) {
    case "halo":
      lookOf(looks, animation.id).halo = fadeAlpha(HALO_FADES[animation.strength].peak, t);
      break;
    case "appear":
      lookOf(looks, animation.id).opacity = appearAlpha(t);
      break;
    case "slide": {
      const remaining = slideRemaining(t);
      lookOf(looks, animation.id).offset = { x: animation.offset.x * remaining, y: animation.offset.y * remaining };
      break;
    }
    case "ghost":
      ghosts.push({ item: animation.item, alpha: fadeAlpha(GHOST_FADES[animation.strength].peak, t) });
      break;
  }
}

export function createAnimator(): Animator {
  const running = new Map<string, Running>();
  const listeners = new Set<() => void>();
  let ghostCount = 0;

  return {
    start(animations) {
      for (const animation of animations) {
        if (animation.kind === "ghost") {
          for (const kind of ENDED_BY_GHOST) {
            running.delete(keyOf(kind, animation.item.id));
          }
        }
      }

      for (const animation of animations) {
        const key = animation.kind === "ghost" ? keyOf("ghost", `${ghostCount++}`) : keyOf(animation.kind, animation.id);
        running.set(key, { animation, start: undefined, duration: durationOf(animation) });
      }

      if (animations.length > 0) {
        listeners.forEach((listener) => listener());
      }
    },

    clear() {
      running.clear();
    },

    tick(now) {
      if (running.size === 0) {
        return IDLE;
      }

      const looks = new Map<string, ObjectLook>();
      const ghosts: Ghost[] = [];

      for (const [key, entry] of running) {
        entry.start ??= now;

        if (now - entry.start >= entry.duration) {
          running.delete(key);
        } else {
          show(entry.animation, progress(entry.start, entry.duration, now), looks, ghosts);
        }
      }

      return { frame: looks.size === 0 && ghosts.length === 0 ? STILL : { looks, ghosts }, running: running.size > 0 };
    },

    onStart(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
