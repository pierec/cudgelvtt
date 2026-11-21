// The grid lines crossing the canvas, one square ([OBJ-3]) apart in world units.

import { viewScale } from "../domain/view";
import type { View } from "../domain/view";

export interface GridLines {
  xs: number[];
  ys: number[];
}

// The fewest CSS pixels between drawn lines; closer grids draw every second line, then every fourth, and so on.
export const MIN_GRID_SPACING = 6;

// Device-pixel positions of the vertical (`xs`) and horizontal (`ys`) lines on a `width` by `height` device-pixel canvas.
export function gridLines(view: View, pixelRatio: number, width: number, height: number, period: number): GridLines {
  const scale = viewScale(view);
  if (!(period > 0) || !(scale > 0) || !(pixelRatio > 0)) {
    return { xs: [], ys: [] };
  }

  let step = period;
  while (step * scale < MIN_GRID_SPACING) {
    step *= 2;
  }

  const spacing = step * scale * pixelRatio;

  return {
    xs: positions(view.x * pixelRatio, spacing, width),
    ys: positions(view.y * pixelRatio, spacing, height),
  };
}

function positions(origin: number, spacing: number, extent: number): number[] {
  const first = Math.ceil(-origin / spacing);
  const found: number[] = [];

  for (let index = first; origin + index * spacing < extent; index += 1) {
    found.push(origin + index * spacing);
  }

  return found;
}
