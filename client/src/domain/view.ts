// The view onto the world: pan and zoom, and the mapping between screen and world points.

import type { Point } from "./wire";

export interface View {
  x: number;
  y: number;
  zoom: number;
}

const FULL_ZOOM = 1;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const ZOOM_PER_WHEEL_UNIT = 0.001;

export function createView(): View {
  return { x: 0, y: 0, zoom: FULL_ZOOM };
}

export function worldToScreen(view: View, x: number, y: number): Point {
  return { x: x * view.zoom + view.x, y: y * view.zoom + view.y };
}

export function screenToWorld(view: View, x: number, y: number): Point {
  return { x: (x - view.x) / view.zoom, y: (y - view.y) / view.zoom };
}

export function zoomAt(view: View, screenX: number, screenY: number, wheelPixels: number): void {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * Math.exp(-wheelPixels * ZOOM_PER_WHEEL_UNIT)));
  const world = screenToWorld(view, screenX, screenY);

  view.zoom = zoom;
  view.x = screenX - world.x * zoom;
  view.y = screenY - world.y * zoom;
}

// Back to one world unit per CSS pixel on whole-pixel offsets ([UI-1b]), keeping what is under
// the given screen point in place to the nearest pixel.
export function resetZoom(view: View, screenX: number, screenY: number): void {
  const world = screenToWorld(view, screenX, screenY);

  view.zoom = FULL_ZOOM;
  view.x = Math.round(screenX - world.x);
  view.y = Math.round(screenY - world.y);
}

export function panBy(view: View, dx: number, dy: number): void {
  view.x += dx;
  view.y += dy;
}
