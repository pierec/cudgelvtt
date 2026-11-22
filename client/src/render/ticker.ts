// The canvas's frame loop: one paint per animation frame however often one is asked for, and another frame for as
// long as `paint` says it has more to show. After `stop`, nothing is painted again.

export interface Ticker {
  request(): void;
  stop(): void;
}

export function createTicker(paint: (now: number) => boolean): Ticker {
  let pending: number | undefined;
  let stopped = false;

  const tick = (now: number): void => {
    pending = undefined;
    if (!stopped && paint(now)) {
      request();
    }
  };

  const request = (): void => {
    if (!stopped) {
      pending ??= requestAnimationFrame(tick);
    }
  };

  return {
    request,
    stop() {
      stopped = true;
      if (pending !== undefined) {
        cancelAnimationFrame(pending);
        pending = undefined;
      }
    },
  };
}
