import { describe, expect, it, vi } from "vitest";

import { createImageCache, type ImageEnvironment } from "../src/render/image-cache";

const FILE = "motion.gif";
const FRAME_MS = 600;

// A cache playing an infinite three-frame GIF, each frame lasting FRAME_MS, painted as the board paints it.
async function playingGif() {
  const image = { onload: null as (() => void) | null, src: "" };
  const environment: ImageEnvironment = {
    secure: true,
    fetch: () => Promise.resolve(new Response("GIF89a")),
    image: () => image as unknown as HTMLImageElement,
    decoder: class {
      static isTypeSupported = (): Promise<boolean> => Promise.resolve(true);

      tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 3, repetitionCount: Infinity } };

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
});
