// Selecting by rectangle: a drag on empty board selects what it encloses ([UI-36]).

import { worldOutline } from "./geometry";
import type { Objects, Outline } from "./geometry";
import { linePath } from "./lines";
import { drawOrder } from "./order";
import type { BoardObject, Point } from "./wire";

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function boundsOf(points: readonly Point[]): Bounds {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);

  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

// The smallest upright box around a drawn outline; an ellipse's from its turned radii.
function outlineBounds(outline: Outline): Bounds {
  if ("polygon" in outline) {
    return boundsOf(outline.polygon);
  }

  const { center, radii } = outline;
  const turn = (outline.rot * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const half = { x: Math.hypot(radii.x * cos, radii.y * sin), y: Math.hypot(radii.x * sin, radii.y * cos) };

  return { left: center.x - half.x, top: center.y - half.y, right: center.x + half.x, bottom: center.y + half.y };
}

// The upright box around what is drawn of an object: a line's path, or any other object's outline, a `point` POI's
// being its dot of world radius `dot` ([UI-31d]).
function drawnBounds(object: BoardObject, objects: Objects, dot: number): Bounds {
  return object.kind === "line" ? boundsOf(linePath(object, objects, dot)) : outlineBounds(worldOutline(object, objects, dot));
}

function encloses(outer: Bounds, inner: Bounds): boolean {
  return inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom <= outer.bottom;
}

// The ids of the objects whose drawn outline, or a line's drawn path, lies wholly inside the rectangle between two
// corners, in draw order ([UI-36]).
export function objectsInside(objects: Objects, corner: Point, opposite: Point, dot = 0): string[] {
  const rectangle = boundsOf([corner, opposite]);

  return drawOrder(objects)
    .filter((object) => encloses(rectangle, drawnBounds(object, objects, dot)))
    .map((object) => object.id);
}
