// The beckon targets lit on this seat's board, each for as long as a playful notice shows ([BECKON-9], [BECKON-9b],
// [BECKON-12], [BECKON-12b]). A light is no part of the board model and leaves no undo step ([BECKON-7]).

import { litTarget } from "../domain/beckon";
import type { Objects } from "../domain/geometry";
import type { BeckonTarget } from "../domain/wire";
import { NOTICE_MS } from "./notices.svelte";
import type { Clock, Timer } from "./ports";

// `target` is what this board lights; `since` is when, on the clock, so that each light pulses on its own phase.
export interface BeckonLight {
  name: string;
  target: BeckonTarget;
  own: boolean;
  since: number;
}

export class Beckons {
  lights = $state.raw<BeckonLight[]>([]);

  private readonly timer: Timer;
  private readonly clock: Clock;
  private readonly expiries = new Set<() => void>();

  constructor(timer: Timer, clock: Clock) {
    this.timer = timer;
    this.clock = clock;
  }

  light(name: string, target: BeckonTarget, own: boolean, objects: Objects): void {
    const light: BeckonLight = { name, target: litTarget(target, objects), own, since: this.clock() };
    this.lights = [...this.lights, light];

    const cancel = this.timer(() => {
      this.expiries.delete(cancel);
      this.lights = this.lights.filter((lit) => lit !== light);
    }, NOTICE_MS);
    this.expiries.add(cancel);
  }

  // Cancels every expiry still to come; the lights shown stay as they are.
  dispose(): void {
    for (const cancel of this.expiries) {
      cancel();
    }

    this.expiries.clear();
  }
}
