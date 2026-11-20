// Sizes and colors shared by layout and paint.

import type { LineWeight } from "../domain/wire";

export const SELECTION_COLOR = "#1f6feb";
export const FALLBACK_FILL = "#ffffff";
// The self-hosted face canvas note text is measured and drawn in, and the popover field uses ([OBJ-9e]).
export const NOTE_FONT_FAMILY = "Courier Prime";
export const NOTE_FONT = `"${NOTE_FONT_FAMILY}", ui-monospace, monospace`;
export const NOTE_PADDING = 4;
// The fallback for a note with no stored size; new notes store the 11px label base ([OBJ-9m]).
export const DEFAULT_NOTE_SIZE = 14;
export const LINE_HEIGHT_RATIO = 1.25;
export const ROOM_LABEL_SIZE = 11;
export const LINE_LABEL_SIZE = 11;
export const POI_LABEL_SIZE = 10;
export const POI_LABEL_GAP_RATIO = 0.8;
export const IMAGE_LABEL_SIZE = 11;
export const IMAGE_LABEL_GAP_RATIO = 0.8;
export const SIZE_READOUT_SIZE = 16;
// A `point` POI's dot radius in CSS pixels, the same at every zoom ([UI-31]).
export const POINT_DOT_RADIUS = 5;
// A line's drawn width per weight in CSS pixels, the same at every zoom; a room's outline is 1.
export const LINE_WEIGHT_PIXELS: Record<LineWeight, number> = { hair: 1, fine: 1.5, bold: 2.5 };
// A dashed line's dash and gap, and a dotted line's gap between round dots, in CSS pixels.
export const LINE_DASH_PIXELS = { dash: 7, gap: 5, dotGap: 4 };
