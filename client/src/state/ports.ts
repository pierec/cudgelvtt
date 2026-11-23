// What the chamber needs from the browser, injected so it runs anywhere, Vitest included.

import type { ClipFactory } from "../domain/skull-sound";
import type { Fetch } from "../domain/sync";
import type { Measure } from "../render/layout";

export type Timer = (run: () => void, ms: number) => void;

export type Navigate = (path: string) => void;

export interface PageVisibility {
  readonly hidden: boolean;
  onHide(listener: () => void): void;
}

// Strings kept in the browser across visits; a storage that cannot be read reads as empty and one that cannot be
// written reports false.
export interface Storage {
  get(key: string): string | null;
  set(key: string, value: string): boolean;
}

export interface ChamberPorts {
  measure: Measure;
  fetch: Fetch;
  timer: Timer;
  navigate: Navigate;
  clip: ClipFactory;
  visibility: PageVisibility;
  storage: Storage;
}
