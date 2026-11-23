// A list of notices that expire: refusals and playful notices each keep one.

import type { Timer } from "./ports";

export interface Notice {
  code: string;
  message: string;
}

export const NOTICE_MS = 6000;

export class Notices<T extends object> {
  items = $state.raw<T[]>([]);

  private readonly timer: Timer;

  constructor(timer: Timer) {
    this.timer = timer;
  }

  add(notice: T): void {
    this.items = [...this.items, notice];

    this.timer(() => {
      this.items = this.items.filter((shown) => shown !== notice);
    }, NOTICE_MS);
  }
}
