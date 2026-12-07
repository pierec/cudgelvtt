// The canvas's frame loop: one paint per animation frame however often one is asked for. Finite effects ask for the
// next frame immediately; image playback can instead wake the same loop when its next frame is due.

export interface Ticker {
  request(): void;
  stop(): void;
}

export interface PaintSchedule {
  immediate: boolean;
  nextAt?: number;
}

export function createTicker(paint: (now: number) => PaintSchedule): Ticker {
  let pending: number | undefined;
  let wake: ReturnType<typeof setTimeout> | undefined;
  let wakeDue: number | undefined;
  let stopped = false;

  const cancelWake = (): void => {
    if (wake !== undefined) {
      clearTimeout(wake);
      wake = undefined;
    }
    wakeDue = undefined;
  };

  const request = (): void => {
    if (stopped) {
      return;
    }

    cancelWake();
    pending ??= requestAnimationFrame(tick);
  };

  const tick = (now: number): void => {
    pending = undefined;
    if (stopped) {
      return;
    }

    const time = wakeDue === undefined ? now : Math.max(now, wakeDue);
    wakeDue = undefined;
    const schedule = paint(time);
    if (schedule.immediate) {
      request();
    } else if (schedule.nextAt !== undefined) {
      const due = schedule.nextAt;
      wake = setTimeout(() => {
        wake = undefined;
        request();
        // A delayed RAF can carry a stale timestamp; an image clock must not repaint with that old time.
        wakeDue = due;
      }, Math.max(0, due - now));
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
      cancelWake();
    },
  };
}
