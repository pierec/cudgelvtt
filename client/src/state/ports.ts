// What the chamber needs from the browser, injected so it runs anywhere, Vitest included.

import type { ImageSize } from "../domain/image-add";
import type { ClipFactory } from "../domain/skull-sound";
import type { Fetch } from "../domain/sync";
import type { TextMeasure } from "../render/layout";

// Runs `run` once after `ms`; the function it returns stops it from running.
export type Timer = (run: () => void, ms: number) => () => void;

// Milliseconds on the clock the board's frames are painted by.
export type Clock = () => number;

export type Navigate = (path: string) => void;

// The size of a local image file, before it is uploaded ([UI-5d]); it rejects when that cannot be read ([UI-5j]).
export type ImageSizeOf = (file: Blob) => Promise<ImageSize>;

// Whether the board may animate: false while the browser asks for reduced motion ([UI-99l]).
export type Motion = () => boolean;

// Strings kept in the browser across visits; a storage that cannot be read reads as empty and one that cannot be
// written reports false.
export interface Storage {
  get(key: string): string | null;
  set(key: string, value: string): boolean;
}

export interface ChamberPorts {
  textMeasure: TextMeasure;
  fetch: Fetch;
  timer: Timer;
  clock: Clock;
  navigate: Navigate;
  imageSize: ImageSizeOf;
  motion: Motion;
  clip: ClipFactory;
  storage: Storage;
}
