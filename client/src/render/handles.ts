// The handles the one selected object offers: painted from this list and hit-tested against it, so what is drawn
// is exactly what can be grabbed.

import { MAX_POLYGON_POINTS, edgeMiddles } from "../domain/geometry";
import { MAX_LINE_BENDS } from "../domain/lines";
import { isPolygon, isResizable } from "../domain/model";
import type { BoardObject, Point } from "../domain/wire";
import type { RenderItem } from "./layout";

// `corner` resizes a box; `vertex` and `edge` reshape a `poly` room or POI, an edge handle inserting a vertex;
// `end`, `bend` and `span` edit a line, a span handle inserting a bend.
export type HandleRole = "corner" | "vertex" | "edge" | "end" | "bend" | "span";

// `index` is the corner, vertex, end or bend; for an edge handle the vertex the edge starts at, and for a span
// handle the index a bend inserted there takes.
export interface Handle {
  at: Point;
  role: HandleRole;
  index: number;
}

function handlesAt(points: readonly Point[], role: HandleRole): Handle[] {
  return points.map((at, index) => ({ at, role, index }));
}

// A turned polygon offers none, nor does a drop-point marker ([UI-99k]); a polygon or line already at its most vertices
// or bends offers no handle inserting one.
export function handlesOf(item: RenderItem, object: BoardObject | undefined): Handle[] {
  if (item.kind === "image" && item.marker) {
    return [];
  }

  if (isPolygon(object)) {
    if (object.rot || (item.kind !== "room" && item.kind !== "poi")) {
      return [];
    }

    const edges = item.outline.length < MAX_POLYGON_POINTS ? handlesAt(edgeMiddles(item.outline), "edge") : [];

    return [...handlesAt(item.outline, "vertex"), ...edges];
  }

  if (object && isResizable(object)) {
    return handlesAt(item.corners, "corner");
  }

  if (item.kind === "line") {
    const spans = item.bends.length < MAX_LINE_BENDS ? handlesAt(item.middles, "span") : [];

    return [...handlesAt(item.ends, "end"), ...handlesAt(item.bends, "bend"), ...spans];
  }

  return [];
}
