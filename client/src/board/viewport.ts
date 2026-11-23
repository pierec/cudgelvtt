// The part of the page the board is drawn in, for widgets placed over it or acting on it.

export interface Viewport {
  rect(): { left: number; top: number };
  size(): { width: number; height: number };
  focusBoard(): void;
}

// Where the canvas puts its viewport once it is on the page.
export interface ViewportSlot {
  current: Viewport | null;
}

export function viewportOf(canvas: HTMLCanvasElement): Viewport {
  return {
    rect: () => canvas.getBoundingClientRect(),
    size: () => ({ width: canvas.clientWidth, height: canvas.clientHeight }),
    focusBoard: () => canvas.focus(),
  };
}
