// The grid lines crossing the canvas, one square ([OBJ-3]) apart in world units.

import { hexLattice, hexSize, hexVertices } from "../domain/hex";
import type { HexGuide } from "../domain/hex";
import { viewScale } from "../domain/view";
import type { View } from "../domain/view";
import type { HexOrientation, Point } from "../domain/wire";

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

const DIRECT_GUIDE_CELLS = 4_000;
const TILE_OVERSAMPLE = 3;
const TILE_MAX_SIDE = 256;

interface HexGridTile {
  orientation: HexOrientation;
  size: number;
  color: string;
  pattern: CanvasPattern;
  scaleX: number;
  scaleY: number;
}

const tiles = new WeakMap<CanvasRenderingContext2D, HexGridTile>();
const ZERO = { x: 0, y: 0 };

function hexGrid(size: number, orientation: HexOrientation) {
  const box = hexSize(orientation, size);
  const { neighbor, major, minor, inWorld } = hexLattice(orientation, box);
  const repeat = inWorld(major * 2, minor);
  const vertices = hexVertices(orientation, box).slice(0, 4);

  return { box, neighbor, repeat, vertices };
}

type HexGrid = ReturnType<typeof hexGrid>;

// Trace half of each cell's edges; the neighboring cells trace their opposites. Work in device
// pixels with a view origin reduced to one repeat, never stepping through world indices.
function traceHexGrid(
  path: Pick<CanvasRenderingContext2D, "beginPath" | "moveTo" | "lineTo">,
  { box, neighbor, repeat, vertices }: HexGrid, origin: Point, width: number, height: number,
): void {
  path.beginPath();
  for (const shift of [ZERO, neighbor]) {
    const x0 = ((origin.x + shift.x) % repeat.x) - repeat.x;
    const y0 = ((origin.y + shift.y) % repeat.y) - repeat.y;
    for (let x = x0; x <= width + 1; x += repeat.x) {
      for (let y = y0; y <= height + 1; y += repeat.y) {
        // Include stroke overhang so neighboring copies of a raster tile meet at the seam.
        if (x + box.w >= -1 && y + box.h >= -1) {
          path.moveTo(x + vertices[0]!.x, y + vertices[0]!.y);
          for (let index = 1; index < vertices.length; index += 1) {
            const point = vertices[index]!;
            path.lineTo(x + point.x, y + point.y);
          }
        }
      }
    }
  }
}

function makeTile(context: CanvasRenderingContext2D, grid: HexGrid, orientation: HexOrientation, size: number, color: string): HexGridTile | undefined {
  const { repeat } = grid;
  const tile = context.canvas.ownerDocument.createElement("canvas");
  tile.width = Math.min(TILE_MAX_SIDE, Math.ceil(repeat.x * TILE_OVERSAMPLE));
  tile.height = Math.min(TILE_MAX_SIDE, Math.ceil(repeat.y * TILE_OVERSAMPLE));
  const paint = tile.getContext("2d");
  if (!paint) {
    return;
  }

  const scaleX = repeat.x / tile.width;
  const scaleY = repeat.y / tile.height;
  paint.setTransform(1 / scaleX, 0, 0, 1 / scaleY, 0, 0);
  paint.strokeStyle = color;
  traceHexGrid(paint, grid, ZERO, repeat.x, repeat.y);
  paint.stroke();

  const pattern = context.createPattern(tile, "repeat");
  return pattern ? { orientation, size, color, pattern, scaleX, scaleY } : undefined;
}

// Sparse guides use crisp vector strokes. Dense guides repeat the same strokes from one bounded
// tile; its transform restores the exact periods and phase even when the raster sides round.
export function paintHexGrid(context: CanvasRenderingContext2D, view: View, pixelRatio: number, guide: HexGuide, color: string): void {
  const size = guide.size * viewScale(view) * pixelRatio;
  const { width, height } = context.canvas;
  const { orientation } = guide;
  if (size <= 1) {
    // No part of a cell this small is half a device pixel from an edge, so the strokes cover it.
    context.fillStyle = color;
    context.fillRect(0, 0, width, height);
    return;
  }

  const grid = hexGrid(size, orientation);
  const { repeat } = grid;
  const origin = { x: (view.x * pixelRatio) % repeat.x, y: (view.y * pixelRatio) % repeat.y };
  if (![repeat.x, repeat.y, origin.x, origin.y].every(Number.isFinite)) {
    return;
  }

  const cells = 2 * (Math.ceil(width / repeat.x) + 3) * (Math.ceil(height / repeat.y) + 3);
  if (cells <= DIRECT_GUIDE_CELLS) {
    traceHexGrid(context, grid, origin, width, height);
    context.strokeStyle = color;
    context.stroke();
    return;
  }

  let tile = tiles.get(context);
  if (!tile || tile.orientation !== orientation || tile.size !== size || tile.color !== color) {
    tile = makeTile(context, grid, orientation, size, color);
    if (!tile) {
      return;
    }
    tiles.set(context, tile);
  }

  tile.pattern.setTransform({ a: tile.scaleX, d: tile.scaleY, e: origin.x, f: origin.y });
  context.fillStyle = tile.pattern;
  context.fillRect(0, 0, width, height);
}

function positions(origin: number, spacing: number, extent: number): number[] {
  const first = Math.ceil(-origin / spacing);
  const found: number[] = [];

  for (let index = first; origin + index * spacing < extent; index += 1) {
    found.push(origin + index * spacing);
  }

  return found;
}
