// How long each animation runs and how it eases, by its progress `t` from 0 to 1.

import type { Strength } from "./animation";

export interface Fade {
  duration: number;
  peak: number;
}

export const HALO_FADES: Record<Strength, Fade> = {
  full: { duration: 1200, peak: 0.8 },
  faint: { duration: 600, peak: 0.35 },
};

export const GHOST_FADES: Record<Strength, Fade> = {
  full: { duration: 800, peak: 0.5 },
  faint: { duration: 500, peak: 0.25 },
};

export const APPEAR_DURATION = 400;
export const SLIDE_DURATION = 300;

// How far along an animation started at `start` is at `now`, held at 0 before it starts and at 1 after it ends.
export function progress(start: number, duration: number, now: number): number {
  return Math.min(1, Math.max(0, now - start) / duration);
}

// Ease-out: strong at first, settling gently.
export function fadeAlpha(peak: number, t: number): number {
  return peak * (1 - t) * (1 - t);
}

// The reverse of a fade: from nothing to fully there, quickly at first.
export function appearAlpha(t: number): number {
  return 1 - (1 - t) * (1 - t);
}

// The share of a slide's offset still left to travel, decelerating into place.
export function slideRemaining(t: number): number {
  return (1 - t) ** 3;
}
