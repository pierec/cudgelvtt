// Sizes and colors shared by layout and paint. A size in world units that keeps its look is its CSS pixels at 100%
// over PX_PER_UNIT.

import { PX_PER_UNIT } from "../domain/view";
import type { LineWeight } from "../domain/wire";

export const SELECTION_COLOR = "#1f6feb";
export const FALLBACK_FILL = "#ffffff";
// The self-hosted face canvas note text is measured and drawn in, and the popover field uses ([OBJ-9e]).
export const NOTE_FONT_FAMILY = "Courier Prime";
export const NOTE_FONT = `"${NOTE_FONT_FAMILY}", ui-monospace, monospace`;
export const NOTE_PADDING = 4 / PX_PER_UNIT;
// The fallback for a note with no stored size; new notes store the 13px label base ([OBJ-9m]). A note's `size` is
// its font size in CSS pixels at 100%.
export const DEFAULT_NOTE_SIZE = 14;
export const LINE_HEIGHT_RATIO = 1.25;
export const ROOM_LABEL_SIZE = fontSize(13);
export const LINE_LABEL_SIZE = fontSize(13);
export const POI_LABEL_SIZE = fontSize(12);
export const POI_LABEL_GAP_RATIO = 0.8;
// A `rect` or `poly` POI's icon spans this much of its box's shorter side, but never more than POI_ICON_MAX_SIZE world
// units, so a large POI keeps a modest mark that zooms with the board ([UI-31h], [UI-31i]).
export const POI_ICON_RATIO = 0.75;
export const POI_ICON_MAX_SIZE = 16;
export const IMAGE_LABEL_SIZE = fontSize(13);
// A frame's legend names a group of rooms, so it reads a size above their labels; it starts this many label heights in
// from the frame's left edge.
export const FRAME_LABEL_SIZE = ROOM_LABEL_SIZE * 1.2;
export const FRAME_LABEL_INSET_RATIO = 2;
export const IMAGE_LABEL_GAP_RATIO = 0.8;
// A frame's scale legend in CSS pixels, the same at every zoom ([SCALE-38]): its text size, each entry's glyph and the
// gap after it, the padding around and between its entries, and its inset from the frame's lower-right corner.
export const SCALE_LEGEND_PIXELS = { font: 11, glyph: 10, gap: 4, pad: 5, inset: 6 };
// No legend is drawn below this zoom ([SCALE-39]), nor on a frame less than so many legends wide or tall on screen
// ([SCALE-40]).
export const SCALE_LEGEND_LEAST_ZOOM = 0.5;
export const SCALE_LEGEND_ROOM = { across: 2.5, down: 3 };
// The size readout's text height in CSS pixels, the same at every zoom ([UI-25]).
export const SIZE_READOUT_PIXELS = 16;
// A `point` POI's dot radius in CSS pixels, the same at every zoom ([UI-31]).
export const POINT_DOT_RADIUS = 5;
// The side of an image add's drop-point marker in CSS pixels, the same at every zoom ([UI-99d]).
export const IMAGE_MARKER_SIZE = 30;
// A line's drawn width per weight in CSS pixels, the same at every zoom; a room's outline is 1.
export const LINE_WEIGHT_PIXELS: Record<LineWeight, number> = { hair: 1, fine: 1.5, bold: 2.5 };
// A dashed line's dash and gap, and a dotted line's gap between round dots, in CSS pixels.
export const LINE_DASH_PIXELS = { dash: 7, gap: 5, dotGap: 4 };
// A double line's gap between its rails, and a crossed line's tick length and least inset from an end, in CSS pixels
// ([LINE-8], [LINE-8b], [LINE-9]); its ticks sit `tickAlong` of the way from each end.
export const LINE_DECORATION_PIXELS = { railGap: 4, tickLength: 16, tickInset: 5 };
export const LINE_TICK_ALONG = 0.12;

// The world size of text `pixels` CSS pixels high at 100%.
export function fontSize(pixels: number): number {
  return pixels / PX_PER_UNIT;
}
