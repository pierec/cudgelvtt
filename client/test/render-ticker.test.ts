import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTicker } from "../src/render/ticker";

describe("ticker", () => {
  let callbacks: Map<number, FrameRequestCallback>;
  let nextHandle: number;

  // Runs the frames requested so far at `now`, as the browser would on its next frame.
  const runFrame = (now: number): void => {
    const due = [...callbacks.values()];
    callbacks.clear();
    due.forEach((callback) => callback(now));
  };

  beforeEach(() => {
    callbacks = new Map();
    nextHandle = 1;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callbacks.set(nextHandle, callback);
      return nextHandle++;
    });
    vi.stubGlobal("cancelAnimationFrame", (handle: number) => callbacks.delete(handle));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("paints once per frame however often one is asked for", () => {
    const painted: number[] = [];
    const ticker = createTicker((now) => {
      painted.push(now);
      return false;
    });

    ticker.request();
    ticker.request();
    ticker.request();
    expect(callbacks.size).toBe(1);

    runFrame(16);
    expect(painted).toEqual([16]);
    expect(callbacks.size).toBe(0);
  });

  it("keeps asking for frames while the paint has more to show", () => {
    let more = true;
    const painted: number[] = [];
    const ticker = createTicker((now) => {
      painted.push(now);
      return more;
    });

    ticker.request();
    runFrame(0);
    expect(callbacks.size).toBe(1);

    more = false;
    runFrame(16);
    expect(painted).toEqual([0, 16]);
    expect(callbacks.size).toBe(0);
  });

  it("paints nothing once stopped", () => {
    const painted: number[] = [];
    const ticker = createTicker((now) => {
      painted.push(now);
      return true;
    });

    ticker.request();
    ticker.stop();
    expect(callbacks.size).toBe(0);

    ticker.request();
    expect(callbacks.size).toBe(0);
    expect(painted).toEqual([]);
  });

  it("paints nothing for a frame already under way when it stops", () => {
    const painted: number[] = [];
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const ticker = createTicker((now) => {
      painted.push(now);
      return true;
    });

    ticker.request();
    ticker.stop();
    runFrame(0);

    expect(painted).toEqual([]);
    expect(callbacks.size).toBe(0);
  });
});
