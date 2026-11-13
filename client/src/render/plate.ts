// The backing plate behind a label: a box around its text, padded in proportion to the font size.

import type { Point } from "../domain/wire";

export interface Plate extends Point {
  w: number;
  h: number;
}

export const PLATE_PADDING_RATIO = 0.25;

// `at` is the label's center, `width` its measured text width and `size` its font size, all in world units.
export function labelPlate(at: Point, width: number, size: number): Plate {
  const padding = size * PLATE_PADDING_RATIO;
  const w = width + 2 * padding;
  const h = size + padding;

  return { x: at.x - w / 2, y: at.y - h / 2, w, h };
}
