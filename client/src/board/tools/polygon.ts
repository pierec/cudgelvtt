// The polygon being drawn with the room or shape tool, one click at a time ([UI-27], [UI-27b], [UI-27c]).

import { MAX_POLYGON_POINTS, MIN_POLYGON_POINTS, gridPoint } from "../../domain/geometry";
import type { Point } from "../../domain/wire";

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
