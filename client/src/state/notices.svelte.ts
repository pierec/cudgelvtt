// A list of notices that expire: refusals and playful notices each keep one, numbering each notice from an arrival
// sequence they may share, so the board can show both in the order they came ([UI-89]).

import type { Timer } from "./ports";

export interface Notice {
  code: string;
  message: string;
}

export const NOTICE_MS = 6000;

// Numbers notices as they arrive, across every list that shares it.
export class NoticeArrivals {
  private last = 0;

  next(): number {
    this.last += 1;
    return this.last;
  }
}

interface Expiry<T> {
  notice: T;
  cancel: () => void;
}

export class Notices<T extends object> {
  items = $state.raw<T[]>([]);

  private readonly timer: Timer;
  // Each notice's expiry still to come, with what cancels it.
  private readonly expiries = new Set<Expiry<T>>();
  private readonly arrivals: NoticeArrivals;
  private readonly arrived = new WeakMap<T, number>();

  constructor(timer: Timer, arrivals: NoticeArrivals = new NoticeArrivals()) {
    this.timer = timer;
    this.arrivals = arrivals;
  }

  add(notice: T): void {
    this.arrived.set(notice, this.arrivals.next());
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

  // The notice's place in its arrival sequence: a later arrival has a larger number.
  arrivalOf(notice: T): number {
    return this.arrived.get(notice) ?? 0;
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
