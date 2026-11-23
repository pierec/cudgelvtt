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
  // Each notice's expiry still to come, with what cancels it.
  private readonly expiries = new Map<() => void, () => void>();

  constructor(timer: Timer) {
    this.timer = timer;
  }

  add(notice: T): void {
    this.items = [...this.items, notice];

    const expire = (): void => {
      this.expiries.delete(expire);
      this.items = this.items.filter((shown) => shown !== notice);
    };
    this.expiries.set(expire, this.timer(expire, NOTICE_MS));
  }

  // Cancels every expiry still to come; the notices shown stay as they are.
  dispose(): void {
    for (const cancel of this.expiries.values()) {
      cancel();
    }

    this.expiries.clear();
  }
}
