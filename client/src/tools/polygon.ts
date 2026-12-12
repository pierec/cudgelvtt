// The polygon being drawn with the room or POI tool, one click at a time ([UI-27], [UI-27b], [UI-27c]).

import { MAX_POLYGON_POINTS, MIN_POLYGON_POINTS, dropPatch, gridPoint, snapPeriod } from "../domain/geometry";
import { newPolygon } from "../domain/model";
import type { BoxKind } from "../domain/model";
import { newId } from "../domain/sync";
import type { NewObject, Point } from "../domain/wire";
import type { RenderItem } from "../render/layout";
import { HANDLE_REACH } from "../render/pick";
import { clearSelectionOnMiss, selectWithTool } from "./clicks";
import type { Mode, ToolContext } from "./context";
import { entryUnder } from "./handles";

export interface Drawing {
  kind: BoxKind;
  vertices: Point[];
}

export type PolygonClick = { finish: true } | { finish: false; vertices: Point[] };

// A click on the first vertex finishes a polygon that has enough vertices; any other adds a vertex where it lands,
// snapped, unless it repeats the first or last vertex or the polygon is full. `reach` is how near counts as on a vertex.
export function polygonClick(vertices: readonly Point[], clicked: Point, reach: number, grid: number): PolygonClick {
  const near = (vertex: Point | undefined): boolean => vertex !== undefined && Math.hypot(clicked.x - vertex.x, clicked.y - vertex.y) <= reach;
  const first = vertices[0];

  if (near(first) && vertices.length >= MIN_POLYGON_POINTS) {
    return { finish: true };
  }

  const vertex = gridPoint(clicked, grid);
  const last = vertices[vertices.length - 1];
  const repeated = near(first) || near(last) || (last !== undefined && last.x === vertex.x && last.y === vertex.y);

  if (repeated || vertices.length >= MAX_POLYGON_POINTS) {
    return { finish: false, vertices: [...vertices] };
  }

  return { finish: false, vertices: [...vertices, vertex] };
}

// A polygon is drawn one click at a time: a click that does not select starts one, snapped as the kind snaps
// ([UI-27], [UI-8c]), and each later click goes to the polygon being drawn. A click on an object that `selects`
// selects it instead ([UI-24c], [UI-26b]).
export function clickPolygonTool(ctx: ToolContext, kind: BoxKind, clicked: Point, shift: boolean, selects: (entry: RenderItem) => boolean): Mode | null {
  const hit = entryUnder(ctx, clicked);

  if (hit && selects(hit)) {
    selectWithTool(ctx, clicked, shift);
    return null;
  }

  clearSelectionOnMiss(ctx, hit, shift);

  const started = drawnOn(ctx, { kind, vertices: [] }, clicked);

  return started && polygonMode(started);
}

// While a polygon is being drawn, a click goes to it ([UI-27c]); a double click or Enter finishes it ([UI-27b]).
function polygonMode(drawing: Drawing): Mode {
  function finish(ctx: ToolContext): null {
    finishPolygon(ctx, drawing);
    return null;
  }

  return {
    click(ctx, clicked) {
      const drawn = drawnOn(ctx, drawing, clicked);

      return drawn ? polygonMode(drawn) : finish(ctx);
    },

    doubleClick: finish,
    confirm: finish,
    overlay: () => ({ drawing: drawing.vertices }),
  };
}

// The polygon being drawn after a click, snapped as its kind snaps ([UI-8c]), or null when the click finishes it.
export function drawnOn(ctx: ToolContext, drawing: Drawing, clicked: Point): Drawing | null {
  const step = polygonClick(drawing.vertices, clicked, ctx.reach(HANDLE_REACH), snapPeriod(drawing.kind, ctx.grid()));

  return step.finish ? null : { kind: drawing.kind, vertices: step.vertices };
}

// The polygon drawn becomes one `add`, parented like any room or POI; fewer than three vertices add nothing
// ([UI-27b]).
export function finishPolygon(ctx: ToolContext, drawing: Drawing): void {
  const polygon = newPolygon(drawing.kind, newId(), drawing.vertices, ctx.toolStyle());
  if (!polygon) {
    return;
  }

  ctx.submit([{ type: "add", object: { ...polygon, ...dropPatch(polygon, { x: polygon.x, y: polygon.y }, ctx.shown) } as NewObject }]);
  ctx.toolDone();
}
