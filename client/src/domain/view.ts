// The view onto the world: pan and zoom, and the mapping between screen and world points.

import type { Point } from "./wire";

// `zoom` is the member's zoom level, 1 at 100%; `x` and `y` are the screen offset of the world origin, in CSS pixels.
export interface View {
  x: number;
  y: number;
  zoom: number;
}

// CSS pixels per world unit at 100% ([UI-1b]): a square of GRID_PERIOD units is 40 pixels across.
export const PX_PER_UNIT = 4;

const FULL_ZOOM = 1;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const ZOOM_PER_WHEEL_UNIT = 0.001;

export function createView(): View {
  return { x: 0, y: 0, zoom: FULL_ZOOM };
}

// CSS pixels per world unit at the view's zoom; divide a size in CSS pixels by it for the same size in world units.
export function viewScale(view: View): number {
  return view.zoom * PX_PER_UNIT;
}

export function worldToScreen(view: View, x: number, y: number): Point {
  const scale = viewScale(view);

  return { x: x * scale + view.x, y: y * scale + view.y };
}

export function screenToWorld(view: View, x: number, y: number): Point {
  const scale = viewScale(view);

  return { x: (x - view.x) / scale, y: (y - view.y) / scale };
}

export function zoomByFactor(view: View, screenX: number, screenY: number, factor: number): void {
  const world = screenToWorld(view, screenX, screenY);

  view.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor));

  const scale = viewScale(view);
  view.x = screenX - world.x * scale;
  view.y = screenY - world.y * scale;
}

export function zoomAt(view: View, screenX: number, screenY: number, wheelPixels: number): void {
  zoomByFactor(view, screenX, screenY, Math.exp(-wheelPixels * ZOOM_PER_WHEEL_UNIT));
}

// Back to 100%, PX_PER_UNIT CSS pixels per world unit, on whole-pixel offsets ([UI-1b]), keeping what is under
// the given screen point in place to the nearest pixel.
export function resetZoom(view: View, screenX: number, screenY: number): void {
  const world = screenToWorld(view, screenX, screenY);

  view.zoom = FULL_ZOOM;
  view.x = Math.round(screenX - world.x * PX_PER_UNIT);
  view.y = Math.round(screenY - world.y * PX_PER_UNIT);
}

export function panBy(view: View, dx: number, dy: number): void {
  view.x += dx;
  view.y += dy;
}
