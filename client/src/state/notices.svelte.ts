// A list of notices that expire: refusals and playful notices each keep one.

import type { Timer } from "./ports";

export interface Notice {
  code: string;
  message: string;
}

export const NOTICE_MS = 6000;

interface Expiry<T> {
  notice: T;
  cancel: () => void;
}

export class Notices<T extends object> {
  items = $state.raw<T[]>([]);

  private readonly timer: Timer;
  // Each notice's expiry still to come, with what cancels it.
  private readonly expiries = new Set<Expiry<T>>();

  constructor(timer: Timer) {
    this.timer = timer;
  }

  add(notice: T): void {
    this.items = [...this.items, notice];

    const expiry: Expiry<T> = {
      notice,
      cancel: this.timer(() => {
        this.expiries.delete(expiry);
        this.items = this.items.filter((shown) => shown !== notice);
      }, NOTICE_MS),
    };
    this.expiries.add(expiry);
  }

  // Drops one notice before its time; the others keep their own expiries ([BECKON-11b]).
  dismiss(notice: T): void {
    for (const expiry of this.expiries) {
      if (expiry.notice === notice) {
        expiry.cancel();
        this.expiries.delete(expiry);
      }
    }

    this.items = this.items.filter((shown) => shown !== notice);
  }

  // Cancels every expiry still to come; the notices shown stay as they are.
  dispose(): void {
    for (const { cancel } of this.expiries) {
      cancel();
    }

    this.expiries.clear();
  }
}
