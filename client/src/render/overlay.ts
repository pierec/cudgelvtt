// What the member's interaction draws over the board: the handles of the one selected object, the polygon being drawn,
// and what the gesture under way shows of itself.

import type { Point } from "../domain/wire";
import type { Handle } from "./handles";

export interface LabelText extends Point {
  text: string;
}

export interface StrokeShown {
  points: readonly Point[];
  color: string;
}

// The ruler's live measurement: its two ends in the world and the distance text between them.
export interface RulerShown {
  from: Point;
  to: Point;
  text: string;
}

export interface Overlay {
  handles: readonly Handle[];
  drawing: readonly Point[] | null;
  sizeReadout: LabelText | null;
  marquee: readonly [Point, Point] | null;
  stroke: StrokeShown | null;
  ruler: RulerShown | null;
}
