import { describe, expect, it, vi } from "vitest";

import { createImageCache, type ImageEnvironment } from "../src/render/image-cache";

const FILE = "motion.gif";
const FRAME_MS = 600;

// A cache playing a three-frame GIF, each frame lasting FRAME_MS, painted as the board paints it.
async function playingGif(repetitionCount: number = Infinity) {
  const image = { onload: null as (() => void) | null, src: "" };
  const environment: ImageEnvironment = {
    secure: true,
    fetch: () => Promise.resolve(new Response("GIF89a")),
    image: () => image as unknown as HTMLImageElement,
    decoder: class {
      static isTypeSupported = (): Promise<boolean> => Promise.resolve(true);

      tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 3, repetitionCount } };

      decode({ frameIndex }: { frameIndex: number }) {
        return Promise.resolve({ image: { frameIndex, duration: FRAME_MS * 1000, close: () => {} } });
      }

      close(): void {}
    },
  };

  const cache = createImageCache("/img", () => {}, environment);
  let shown: CanvasImageSource | undefined;
  const paint = (now: number): number | undefined => {
    cache.tick(now);
    shown = cache.get(FILE);
    return cache.reconcile(now, new Set([FILE]));
  };
  const shownFrame = (): number | undefined => (shown as unknown as { frameIndex?: number }).frameIndex;

  cache.get(FILE);
  image.onload?.();
  paint(0);
  await vi.waitFor(() => {
    paint(0);
    expect(shownFrame()).toBe(0);
  });

  return { cache, paint, shownFrame };
}

describe("image cache", () => {
  it("resumes a hidden GIF with the delay left when it was hidden, not when it was last painted", async () => {
    const { cache, paint, shownFrame } = await playingGif();

    cache.pause(150);
    cache.resume();

    expect(paint(5000)).toBe(5000 + FRAME_MS - 150);

    paint(5000 + FRAME_MS - 151);
    expect(shownFrame()).toBe(0);

    paint(5000 + FRAME_MS - 150);
    paint(5000 + FRAME_MS - 150);
    expect(shownFrame()).toBe(1);
  });

  it("advances at most one frame after a long unpainted gap and re-anchors from that paint", async () => {
    const { paint, shownFrame } = await playingGif();

    expect(paint(10000)).toBe(10000 + FRAME_MS);
    expect(shownFrame()).toBe(1);

    paint(10000 + FRAME_MS - 1);
    expect(shownFrame()).toBe(1);

    await vi.waitFor(() => {
      paint(10000 + FRAME_MS);
      expect(shownFrame()).toBe(2);
    });
  });

  it("still accumulates a deadline that is less than one frame duration late", async () => {
    const { paint, shownFrame } = await playingGif();

    expect(paint(FRAME_MS + 150)).toBe(FRAME_MS * 2);
    expect(shownFrame()).toBe(1);
  });

  it("burns no finite repeat beyond the one advance after a long unpainted gap", async () => {
    const { paint, shownFrame } = await playingGif(0);

    expect(paint(10000)).toBe(10000 + FRAME_MS);
    expect(shownFrame()).toBe(1);

    await vi.waitFor(() => {
      paint(10000 + FRAME_MS);
      expect(shownFrame()).toBe(2);
    });
    expect(paint(10000 + FRAME_MS * 2)).toBeUndefined();
    expect(shownFrame()).toBe(2);
  });
});
