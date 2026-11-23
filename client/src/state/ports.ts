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

export interface ChamberPorts {
  measure: Measure;
  fetch: Fetch;
  timer: Timer;
  navigate: Navigate;
  clip: ClipFactory;
  visibility: PageVisibility;
}
