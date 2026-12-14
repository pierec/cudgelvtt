// The render list: every drawn geometry of the objects to show, in world coordinates, in draw order.

import { endTicks, offsetPath } from "../domain/curve";
import { labelAnchor, offsetLabel, pathLength, pointAlong, rotatedAround, worldAnchor, worldOutline } from "../domain/geometry";
import type { Objects, Outline } from "../domain/geometry";
import type { ImagePlacement } from "../domain/image-add";
import { lineShape, orderedDecorations } from "../domain/lines";
import { drawOrder } from "../domain/order";
import { frameLegend } from "../domain/scale";
import type { StepLine } from "../domain/scale";
import { PX_PER_UNIT } from "../domain/view";
import type { BoardObject, FrameObject, PoiIcon, PoiObject, ImageObject, LabelOffset, LineDash, LineObject, NoteObject, Point, RoomObject, HexObject } from "../domain/wire";
import { layoutLabelText } from "./label-text";
import type { LabelLine } from "./label-text";
import { headingSize, layoutNoteText } from "./note-text";
import type { HeadingLevel } from "./note-text";
import type { NoteLine } from "./note-text";
import { DEFAULT_NOTE_SIZE, FRAME_LABEL_INSET_RATIO, FRAME_LABEL_SIZE, fontSize, IMAGE_LABEL_GAP_RATIO, IMAGE_LABEL_SIZE, IMAGE_MARKER_SIZE, POI_ICON_MAX_SIZE, POI_ICON_RATIO, POI_LABEL_GAP_RATIO, POI_LABEL_SIZE, LINE_DECORATION_PIXELS, LINE_HEIGHT_RATIO, LINE_LABEL_SIZE, LINE_TICK_ALONG, LINE_WEIGHT_PIXELS, NOTE_PADDING, POINT_DOT_RADIUS, ROOM_LABEL_SIZE, SCALE_LEGEND_LEAST_ZOOM, SCALE_LEGEND_PIXELS, SCALE_LEGEND_ROOM } from "./style";

// `mono` measures in the note font ([OBJ-9e]); otherwise in the label font, `bold` in its bold weight.
export type TextMeasure = (text: string, size: number, face?: "mono" | "bold") => number;

const FIT_EPSILON = 1e-6;

export type Corners = [Point, Point, Point, Point];

// A label's lines as one block, `width` by `height` and centered on its position; `text` is what its lines draw, one
// line each, and `size` the size of its plain lines.
export interface ItemLabel extends Point {
  text: string;
  size: number;
  width: number;
  height: number;
  lines: LabelLine[];
}

// Where a label's anchor sits on its block: its middle; the middle of a plain first line, the rest hanging below; or
// the left end of its first line, the rest below it.
type LabelPlacement = "centered" | "hanging" | "legend";

export type { NoteLine } from "./note-text";

interface Labelled {
  label?: ItemLabel;
}

interface ItemBase {
  id: string;
  center: Point;
  corners: Corners;
}

// A POI's icon, upright and centered on (`x`, `y`), drawn inside the circle `size` wide around that point.
export interface ItemIcon extends Point {
  shape: PoiIcon;
  size: number;
}

// A room or POI, drawn by its outline: vertices, or `radii` around `center` for an ellipse or a `point` POI's dot.
// A `point` POI with an icon draws the icon in place of its dot, and its `radii` are the circle around the icon.
export interface OutlinedItem extends ItemBase, Labelled {
  kind: "room" | "poi" | "hex";
  rot: number;
  outline: Point[];
  radii?: Point;
  icon?: ItemIcon;
}

// An image whose size is still unread is drawn as its drop-point marker: `marker` is the world point it marks and
// whether it pulses, and its corners are the square it is drawn as ([UI-13d]).
export interface ImageItem extends ItemBase, Labelled {
  kind: "image";
  marker?: ImageMarker;
}

export interface ImageMarker extends Point {
  pulsing: boolean;
}

// How the image `id` is drawn as a drop-point marker: from its top-left corner at a drop's point or centred on a
// paste's, and whether it pulses ([UI-99e], [UI-99l]); undefined for any image that is not one.
export interface MarkerLook {
  placement: ImagePlacement;
  pulsing: boolean;
}

export type MarkerLooks = (id: string) => MarkerLook | undefined;

const NO_MARKERS: MarkerLooks = () => undefined;

export interface NoteItem extends ItemBase, NoteText {
  kind: "note";
  rot: number;
  lineHeight: number;
  textWidth: number;
  textHeight: number;
  clipped: boolean;
}

// `width` is the drawn width in world units at the scale laid out for, the same on screen at every zoom. A double
// line is drawn as its `rails` and a crossed line with its `ticks`, likewise a fixed size on screen ([LINE-8], [LINE-9]).
export interface LineItem extends ItemBase, Labelled {
  kind: "line";
  ends: Point[];
  bends: Point[];
  middles: Point[];
  path: Point[];
  attached: { first?: string; last?: string };
  width: number;
  dash: LineDash;
  rails?: [Point[], Point[]];
  ticks?: [Point, Point][];
}

// A frame is drawn as its border alone, `width` wide and dashed like a line, its label set into the top edge. While it
// draws its legend, `legend` lists the scales it sets and `legendBox` places them.
export interface FrameItem extends ItemBase, Labelled {
  kind: "frame";
  width: number;
  dash: LineDash;
  legend?: StepLine[];
  legendBox?: LegendBox;
}

// Where a frame's legend is drawn, in the world at the scale laid out for: the box it fills, its text size, and the
// left end of each entry's glyph, the gap after a glyph and the glyph's side.
export interface LegendBox extends Point {
  width: number;
  height: number;
  size: number;
  glyph: number;
  gap: number;
  starts: number[];
}

export type RenderItem = OutlinedItem | ImageItem | NoteItem | LineItem | FrameItem;

export type BoxItem = Exclude<RenderItem, LineItem>;

// Laid out at `scale`, the CSS pixels per world unit, which sets how large a `point` POI's dot, a line's width and a
// drop-point marker are in the world ([UI-31], [UI-99d]).
export function layout(objects: Objects, textMeasure: TextMeasure, scale = PX_PER_UNIT, markers: MarkerLooks = NO_MARKERS): RenderItem[] {
  const dot = POINT_DOT_RADIUS / scale;

  return drawOrder(objects).map((object) => renderItem(object, objects, textMeasure, dot, scale, markers));
}

// Whether a drop-point marker is drawn pulsing, so the board keeps painting frames ([ARCH-16]).
export function pulsingMarkerIn(renderList: readonly RenderItem[]): boolean {
  return renderList.some((item) => item.kind === "image" && item.marker?.pulsing === true);
}

// Lays the board out again at `scale`, as `layout` does.
export type Layout = (objects: Objects, scale?: number) => RenderItem[];

// An object's item as last laid out: the objects its layout read, and the scale, if its item depends on one.
interface LaidOut {
  object: BoardObject;
  read: ReadonlyMap<string, BoardObject | undefined>;
  scale: number | undefined;
  item: RenderItem;
}

// `layout`, reusing each object's item for as long as neither the object, nor any object its layout read, nor the
// scale where it matters, nor what `textMeasure` measures has changed, so a gesture or a zoom lays out only what it moved.
// A drop-point marker, whose look `markers` gives, is laid out afresh each time.
export function createLayout(textMeasure: TextMeasure, markers: MarkerLooks = NO_MARKERS): Layout {
  let laidOut = new Map<string, LaidOut>();
  let measured = "";

  return (objects, scale = PX_PER_UNIT) => {
    const dot = POINT_DOT_RADIUS / scale;
    const fonts = measureFingerprint(textMeasure);
    const previous = fonts === measured ? laidOut : new Map<string, LaidOut>();

    measured = fonts;
    laidOut = new Map();

    return drawOrder(objects).map((object) => {
      const cached = previous.get(object.id);
      if (cached && stillLaidOut(cached, object, objects, scale)) {
        laidOut.set(object.id, cached);
        return cached.item;
      }

      const reads = new RecordedReads(objects);
      const item = renderItem(object, reads, textMeasure, dot, scale, markers);
      if (!reads.whole && !(item.kind === "image" && item.marker)) {
        laidOut.set(object.id, { object, read: reads.read, scale: scaleDependent(object) ? scale : undefined, item });
      }

      return item;
    });
  };
}

// A line's width and a POI's dot are sized for the scale they are laid out at ([UI-31]).
function scaleDependent(object: BoardObject): boolean {
  return object.kind === "line" || object.kind === "poi" || object.kind === "frame";
}

function stillLaidOut(cached: LaidOut, object: BoardObject, objects: Objects, scale: number): boolean {
  if (cached.object !== object || (cached.scale !== undefined && cached.scale !== scale)) {
    return false;
  }

  for (const [id, read] of cached.read) {
    if (objects.get(id) !== read) {
      return false;
    }
  }

  return true;
}

// Changes once the fonts text is measured in do, such as when the note font arrives. Measured at a note's own sizes,
// since a browser rounds a few-pixel font's advances and could hide the change.
function measureFingerprint(textMeasure: TextMeasure): string {
  const size = fontSize(DEFAULT_NOTE_SIZE);

  return [textMeasure(ADVANCE_SAMPLE, size, "mono"), textMeasure(ADVANCE_SAMPLE, headingSize(size, 1), "mono"), textMeasure(ADVANCE_SAMPLE, headingSize(size, 2), "mono"), textMeasure(ADVANCE_SAMPLE, size)].join(" ");
}

// The board as one object's layout sees it, recording each object it looks up; reading the whole board makes the
// item depend on every object, so it is not reused.
class RecordedReads implements ReadonlyMap<string, BoardObject> {
  readonly read = new Map<string, BoardObject | undefined>();
  whole = false;

  constructor(private readonly objects: Objects) {}

  get(id: string): BoardObject | undefined {
    const object = this.objects.get(id);
    this.read.set(id, object);
    return object;
  }

  has(id: string): boolean {
    return this.get(id) !== undefined;
  }

  get size(): number {
    return this.wholeBoard().size;
  }

  forEach(each: (object: BoardObject, id: string, map: ReadonlyMap<string, BoardObject>) => void): void {
    this.wholeBoard().forEach((object, id) => each(object, id, this));
  }

  entries(): MapIterator<[string, BoardObject]> {
    return this.wholeBoard().entries();
  }

  keys(): MapIterator<string> {
    return this.wholeBoard().keys();
  }

  values(): MapIterator<BoardObject> {
    return this.wholeBoard().values();
  }

  [Symbol.iterator](): MapIterator<[string, BoardObject]> {
    return this.wholeBoard()[Symbol.iterator]();
  }

  private wholeBoard(): Objects {
    this.whole = true;
    return this.objects;
  }
}

export function outlinePoints(item: BoxItem): Point[] {
  return "outline" in item ? item.outline : item.corners;
}

function renderItem(object: BoardObject, objects: Objects, textMeasure: TextMeasure, dot: number, scale: number, markers: MarkerLooks): RenderItem {
  if (object.kind === "line") {
    return lineItem(object, objects, textMeasure, dot, scale);
  }

  const anchor = worldAnchor(object, objects);
  const look = object.kind === "image" ? markers(object.id) : undefined;
  if (object.kind === "image" && look) {
    return markerItem(object, anchor, look, scale, textMeasure);
  }

  const center = { x: anchor.x + object.w / 2, y: anchor.y + object.h / 2 };

  const unrotated: Corners = [
    { x: anchor.x, y: anchor.y },
    { x: anchor.x + object.w, y: anchor.y },
    { x: anchor.x + object.w, y: anchor.y + object.h },
    { x: anchor.x, y: anchor.y + object.h },
  ];

  const base: ItemBase = { id: object.id, center, corners: unrotated.map((corner) => rotatedAround(center, corner, object.rot)) as Corners };

  switch (object.kind) {
    case "room":
    case "hex":
      return roomItem(base, object, objects, textMeasure);
    case "poi":
      return poiItem(base, object, objects, textMeasure, dot);
    case "note":
      return noteItem(base, object, textMeasure);
    case "image":
      return imageItem(base, object, textMeasure);
    case "frame":
      return frameItem(base, object, textMeasure, scale);
  }
}

// A frame's label sits on its top edge near the left corner, like a fieldset's legend.
function frameItem(base: ItemBase, object: FrameObject, textMeasure: TextMeasure, scale: number): FrameItem {
  const width = (LINE_WEIGHT_PIXELS[object.props?.weight] as number | undefined ?? LINE_WEIGHT_PIXELS.fine) / scale;
  const [topLeft] = base.corners;
  const legend = { x: topLeft.x + FRAME_LABEL_SIZE * FRAME_LABEL_INSET_RATIO, y: topLeft.y };

  return { ...base, kind: "frame", width, dash: object.props?.dash ?? "dashed", ...labelOf(object.props, legend, FRAME_LABEL_SIZE, textMeasure, "legend"), ...scaleLegend(base, object, textMeasure, scale) };
}

// A frame that sets a scale lists it inside its lower-right corner, a fixed size on screen ([SCALE-38]); it draws none
// zoomed out below half ([SCALE-39]) nor on a frame too small on screen to hold it ([SCALE-40]).
function scaleLegend(base: ItemBase, object: FrameObject, textMeasure: TextMeasure, scale: number): Pick<FrameItem, "legend" | "legendBox"> {
  const legend = object.props ? frameLegend(object) : [];
  if (legend.length === 0 || scale / PX_PER_UNIT < SCALE_LEGEND_LEAST_ZOOM) {
    return {};
  }

  const { font, glyph, gap, pad, inset } = SCALE_LEGEND_PIXELS;
  const widths = legend.map(({ text }) => glyph + gap + textMeasure(text, font));
  const width = widths.reduce((sum, entry) => sum + entry, 2 * pad * legend.length);
  const height = font + 2 * pad;
  const xs = base.corners.map((corner) => corner.x);
  const ys = base.corners.map((corner) => corner.y);
  const right = Math.max(...xs);
  const bottom = Math.max(...ys);

  if ((right - Math.min(...xs)) * scale < width * SCALE_LEGEND_ROOM.across || (bottom - Math.min(...ys)) * scale < height * SCALE_LEGEND_ROOM.down) {
    return {};
  }

  const x = right - (inset + width) / scale;
  const starts = widths.map((_, index) => x + (pad * (2 * index + 1) + widths.slice(0, index).reduce((sum, entry) => sum + entry, 0)) / scale);

  return {
    legend,
    legendBox: { x, y: bottom - (inset + height) / scale, width: width / scale, height: height / scale, size: font / scale, glyph: glyph / scale, gap: gap / scale, starts },
  };
}

// An image's label is centered just below the upright box bounding its rotated corners, and is never rotated ([UI-39]).
function imageItem(base: ItemBase, object: ImageObject, textMeasure: TextMeasure): ImageItem {
  const bottom = Math.max(...base.corners.map((corner) => corner.y));
  const below = { x: base.center.x, y: bottom + IMAGE_LABEL_SIZE * IMAGE_LABEL_GAP_RATIO };

  return { ...base, kind: object.kind, ...labelOf(object.props, below, IMAGE_LABEL_SIZE, textMeasure, "hanging") };
}

// A drop-point marker is a square of one size on screen at every zoom at the point it marks, guessing nothing of the
// box: hanging from a drop's point or centred on a paste's, as the box will ([UI-99d], [UI-99e]). Its label hangs below
// it as an image's does ([UI-99j]).
function markerItem(object: ImageObject, at: Point, look: MarkerLook, scale: number, textMeasure: TextMeasure): ImageItem {
  const side = IMAGE_MARKER_SIZE / scale;
  const left = look.placement === "drop" ? at.x : at.x - side / 2;
  const top = look.placement === "drop" ? at.y : at.y - side / 2;
  const corners: Corners = [
    { x: left, y: top },
    { x: left + side, y: top },
    { x: left + side, y: top + side },
    { x: left, y: top + side },
  ];
  const base: ItemBase = { id: object.id, center: { x: left + side / 2, y: top + side / 2 }, corners };

  return { ...imageItem(base, object, textMeasure), marker: { x: at.x, y: at.y, pulsing: look.pulsing } };
}

function outlinedItem(base: ItemBase, object: RoomObject | HexObject | PoiObject, outline: Outline, label: Labelled): OutlinedItem {
  if ("polygon" in outline) {
    return { ...base, kind: object.kind, rot: outline.rot ?? 0, outline: outline.polygon, ...label };
  }

  return { ...base, kind: object.kind, rot: outline.rot, outline: [], radii: outline.radii, ...label };
}

function roomItem(base: ItemBase, object: RoomObject | HexObject, objects: Objects, textMeasure: TextMeasure): OutlinedItem {
  const outline = worldOutline(object, objects);

  return outlinedItem(base, object, outline, labelOf(object.props, object.kind === "hex" ? base.center : labelAnchor(outline, base.center), ROOM_LABEL_SIZE, textMeasure, "centered"));
}

// A POI's label is centered just below its box, or below its dot or icon for a `point` ([UI-31]).
function poiItem(base: ItemBase, object: PoiObject, objects: Objects, textMeasure: TextMeasure, dot: number): OutlinedItem {
  const outline = worldOutline(object, objects, dot);
  const point = "radii" in outline && object.props.shape === "point" ? outline.radii.y : undefined;
  const bottom = point !== undefined ? base.center.y + point : Math.max(...base.corners.map((corner) => corner.y));
  const below = { x: base.center.x, y: bottom + POI_LABEL_SIZE * POI_LABEL_GAP_RATIO };
  const item = outlinedItem(base, object, outline, labelOf(object.props, below, POI_LABEL_SIZE, textMeasure, "hanging"));
  const icon = poiIcon(object, outline, base.center, point);

  return icon ? { ...item, icon } : item;
}

// A `point` POI's icon fills the circle of its outline, `point` its radius ([UI-31j]); a sized POI's spans
// POI_ICON_RATIO of its box's shorter side up to a cap, centered as a room's label is ([UI-31g], [UI-31h]).
function poiIcon(object: PoiObject, outline: Outline, center: Point, point: number | undefined): ItemIcon | undefined {
  const shape = object.props.icon;
  if (!shape) {
    return undefined;
  }

  if (point !== undefined) {
    return { shape, ...center, size: 2 * point };
  }

  return { shape, ...labelAnchor(outline, center), size: Math.min(Math.min(object.w, object.h) * POI_ICON_RATIO, POI_ICON_MAX_SIZE) };
}

function labelOf(props: { label?: string; label_at?: LabelOffset } | undefined, at: Point, size: number, textMeasure: TextMeasure, placement: LabelPlacement): Labelled {
  const source = String(props?.label ?? "");
  if (!source) {
    return {};
  }

  const block = layoutLabelText(source, size, (text, lineSize, bold) => textMeasure(text, lineSize, bold ? "bold" : undefined));
  const anchor = offsetLabel(props, at);
  const firstSize = block.lines[0]?.size ?? size;
  const top = { centered: anchor.y - block.height / 2, hanging: anchor.y - size / 2, legend: anchor.y - firstSize / 2 }[placement];
  const x = placement === "legend" ? anchor.x + block.width / 2 : anchor.x;
  const lines = block.lines.map((line) => ({ ...line, x: x + line.x, y: top + line.y }));

  return { label: { text: lines.map((line) => line.text).join("\n"), x, y: top + block.height / 2, size, width: block.width, height: block.height, lines } };
}

function attachedEnds(line: LineObject): LineItem["attached"] {
  const points = line.props?.points ?? [];
  const first = points[0];
  const last = points[points.length - 1];

  return {
    ...(first && "object" in first ? { first: first.object } : {}),
    ...(last && "object" in last ? { last: last.object } : {}),
  };
}

function lineItem(line: LineObject, objects: Objects, textMeasure: TextMeasure, dot: number, scale: number): LineItem {
  const { path, ends, bends, middles } = lineShape(line, objects, dot);
  const width = (LINE_WEIGHT_PIXELS[line.props?.weight] as number | undefined ?? LINE_WEIGHT_PIXELS.fine) / scale;
  const middle = pointAlong(path, pathLength(path) / 2);
  const xs = path.map((point) => point.x);
  const ys = path.map((point) => point.y);
  const left = Math.min(...xs) - width / 2;
  const right = Math.max(...xs) + width / 2;
  const top = Math.min(...ys) - width / 2;
  const bottom = Math.max(...ys) + width / 2;

  return {
    id: line.id,
    kind: line.kind,
    center: middle,
    corners: [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }],
    ends,
    bends,
    middles,
    path,
    attached: attachedEnds(line),
    width,
    dash: line.props?.dash ?? "solid",
    ...decorationsOf(line, path, scale),
    ...labelOf(line.props, middle, LINE_LABEL_SIZE, textMeasure, "centered"),
  };
}

// The rails and ticks of a line's decorations along its drawn path, a fixed size on screen ([LINE-8b]).
function decorationsOf(line: LineObject, path: Point[], scale: number): Pick<LineItem, "rails" | "ticks"> {
  const decorations = orderedDecorations(line.props?.decorations);
  const rail = LINE_DECORATION_PIXELS.railGap / scale / 2;
  const { tickInset, tickLength } = LINE_DECORATION_PIXELS;
  const ticks = decorations.includes("crossed") ? endTicks(path, LINE_TICK_ALONG, tickInset / scale, tickLength / scale) : [];

  return {
    ...(decorations.includes("double") ? { rails: [offsetPath(path, rail), offsetPath(path, -rail)] as [Point[], Point[]] } : {}),
    ...(ticks.length > 0 ? { ticks } : {}),
  };
}

// Measured over a run of columns, so a fractional advance does not drift.
const ADVANCE_SAMPLE = "0".repeat(10);

// A note's text laid out `textWidth` wide at its own size, as the board draws it ([OBJ-9c] to
// [OBJ-9l]).
export interface NoteText {
  size: number;
  // The width of one column of body text, and of each heading level's text.
  advance: number;
  headingAdvance: Record<HeadingLevel, number>;
  lines: NoteLine[];
}

export function noteLineAdvance(text: Pick<NoteText, "advance" | "headingAdvance">, line: Pick<NoteLine, "level">): number {
  return line.level ? text.headingAdvance[line.level] : text.advance;
}

export function noteText(object: NoteObject, textWidth: number, textMeasure: TextMeasure): NoteText {
  const size = fontSize(object.props?.size || DEFAULT_NOTE_SIZE);
  const advance = (at: number): number => textMeasure(ADVANCE_SAMPLE, at, "mono") / ADVANCE_SAMPLE.length;
  const lines = layoutNoteText(String(object.props?.text ?? ""), { size, wrap: object.props?.wrap !== false, textWidth, advance });

  return { size, advance: advance(size), headingAdvance: { 1: advance(headingSize(size, 1)), 2: advance(headingSize(size, 2)) }, lines };
}

function noteItem(base: ItemBase, object: NoteObject, textMeasure: TextMeasure): NoteItem {
  const textWidth = Math.max(0, object.w - 2 * NOTE_PADDING);
  const textHeight = Math.max(0, object.h - 2 * NOTE_PADDING);
  const text = noteText(object, textWidth, textMeasure);

  return {
    ...base,
    kind: object.kind,
    rot: object.rot || 0,
    ...text,
    lineHeight: text.size * LINE_HEIGHT_RATIO,
    textWidth,
    textHeight,
    clipped: overflows(text.lines, textWidth, textHeight),
  };
}

// Measured on the drawn lines, a heading by its larger height ([OBJ-9d], [OBJ-9k]).
function overflows(lines: readonly NoteLine[], textWidth: number, textHeight: number): boolean {
  const height = lines.reduce((total, line) => total + line.height, 0);

  return height > textHeight + FIT_EPSILON || lines.some((line) => line.width > textWidth + FIT_EPSILON);
}
