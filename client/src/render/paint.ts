// Painting a render list onto a canvas; it positions nothing that layout has not.

import { GRID_PERIOD, edgeMiddles } from "../domain/geometry";
import type { Objects } from "../domain/geometry";
import { MAX_LINE_BENDS } from "../domain/lines";
import { isPolygon, isResizable } from "../domain/model";
import { PX_PER_UNIT, viewScale } from "../domain/view";
import type { View } from "../domain/view";
import type { BoardObject, Point } from "../domain/wire";
import type { AnimationLooks } from "./animation/frame";
import { gridLines } from "./grid";
import { outlinePoints } from "./layout";
import type { ItemLabel, LineItem, Measure, NoteItem, NoteLine, OutlinedItem, RenderItem } from "./layout";
import { headingSize, weightRuns } from "./note-text";
import type { Palette } from "./palette";
import { FALLBACK_FILL, LINE_DASH_PIXELS, NOTE_FONT, NOTE_PADDING, SELECTION_COLOR, SIZE_READOUT_PIXELS } from "./style";

const SELECTION_LINE_WIDTH = 3;
const NOTE_TEXT_COLOR = "#1a1a1a";
const LABEL_HALO_RATIO = 0.25;
const GRID_ALPHA = 0.08;
const CLIP_MARK_COLOR = "#c0392b";
const LABEL_FONT = "sans-serif";
const RULE_WIDTH_RATIO = 0.08;
const HANDLE_SIZE = 8;
const EDGE_HANDLE_SIZE = 6;
const CLIP_MARK_SIZE = 6 / PX_PER_UNIT;
const HALO_WIDTH = 10;
const GHOST_LINE_WIDTH = 1.5;
const MARQUEE_DASH = 4;
const DOT_MIN_PIXELS = 2;
const STROKE_WIDTH = 2;
const RING_RADIUS = 4;
const RING_LINE_WIDTH = 1.5;
const STROKE_ALPHA = 0.6;

export interface ImageSource {
  get(file: string): CanvasImageSource | undefined;
}

export interface LabelText extends Point {
  text: string;
}

export interface StrokeShown {
  points: readonly Point[];
  color: string;
}

// Text is set at its size in CSS pixels at 100% and scaled down into the world, since a browser sets a font of a few
// pixels with rounded advances that no longer match the glyphs once the view scales them up.
const TEXT_SCALE = PX_PER_UNIT;

export function noteMeasurer(context: CanvasRenderingContext2D): Measure {
  return (text, size, face) => {
    context.font = `${size * TEXT_SCALE}px ${face === "mono" ? NOTE_FONT : LABEL_FONT}`;
    return context.measureText(text).width / TEXT_SCALE;
  };
}

// Sets the font and moves the origin to `at`, at the scale text is set in; the caller saves and restores the context.
function setText(context: CanvasRenderingContext2D, at: Point, size: number, face: string, bold = false): void {
  context.translate(at.x, at.y);
  context.scale(1 / TEXT_SCALE, 1 / TEXT_SCALE);
  context.font = `${bold ? "bold " : ""}${size * TEXT_SCALE}px ${face}`;
}

// Image files loaded once each, by `file`; `get` is undefined until a file has loaded, and for good if it fails.
export function createImageCache(directory: string, onLoad: () => void): ImageSource {
  const loaded = new Map<string, HTMLImageElement | undefined>();

  return {
    get(file) {
      if (!loaded.has(file)) {
        const image = new Image();
        loaded.set(file, undefined);
        image.onload = () => {
          loaded.set(file, image);
          onLoad();
        };
        image.src = `${directory}/${file}`;
      }

      return loaded.get(file);
    },
  };
}

// What the board is: the objects laid out, and how and where they are viewed.
export interface Scene {
  pixelRatio: number;
  view: View;
  palette: Palette;
  renderList: readonly RenderItem[];
  objects: Objects;
  images: ImageSource;
}

// What this tab alone shows over the board, never moved by an animation. `drawing` is the vertices of the polygon
// being drawn, if any; `sizeReadout` the size text to show, if any; `marquee` the two corners of the rectangle being
// dragged to select by, if any ([UI-36]).
export interface Overlays {
  selection: readonly string[];
  drawing: readonly Point[] | null;
  sizeReadout: LabelText | null;
  marquee: readonly [Point, Point] | null;
  stroke: StrokeShown | null;
}

export function draw(context: CanvasRenderingContext2D, scene: Scene, overlays: Overlays, animated: AnimationLooks): void {
  const { pixelRatio, view, palette, renderList, objects, images } = scene;
  const { selection, drawing, sizeReadout, marquee, stroke } = overlays;
  const canvas = context.canvas;
  const zoom = viewScale(view);
  const scale = pixelRatio * zoom;
  const worldTransform = () => context.setTransform(scale, 0, 0, scale, pixelRatio * view.x, pixelRatio * view.y);

  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = palette.background;
  context.fillRect(0, 0, canvas.width, canvas.height);

  worldTransform();
  for (const item of renderList) {
    if (item.kind === "room") {
      drawAnimated(context, item, animated, () => drawRoomFill(context, item, objects.get(item.id)));
    }
  }

  context.setTransform(1, 0, 0, 1, 0, 0);
  drawGrid(context, view, pixelRatio, GRID_PERIOD, palette.grid);

  worldTransform();
  context.lineWidth = 1 / zoom;
  context.strokeStyle = palette.outline;

  drawHalos(context, renderList, animated, zoom, palette.highlight);

  for (const item of renderList) {
    drawAnimated(context, item, animated, () => drawItem(context, item, objects.get(item.id), images, palette));
  }

  drawGhosts(context, animated, zoom, palette.outline);

  for (const item of renderList.filter((candidate) => selection.includes(candidate.id))) {
    drawSelectionMark(context, item, zoom);
  }

  const only = selection.length === 1 ? renderList.find((item) => item.id === selection[0]) : undefined;
  if (only) {
    drawHandlesOf(context, only, objects.get(only.id), zoom);
  }

  if (drawing && drawing.length > 0) {
    drawPolygonInProgress(context, drawing, zoom);
  }

  if (sizeReadout) {
    drawLabel(context, { ...sizeReadout, size: SIZE_READOUT_PIXELS / zoom }, palette);
  }

  if (marquee) {
    drawMarquee(context, marquee, zoom);
  }

  if (stroke) {
    drawStroke(context, stroke, zoom);
  }
}

function drawStroke(context: CanvasRenderingContext2D, stroke: StrokeShown, zoom: number): void {
  context.save();
  context.beginPath();
  tracePath(context, stroke.points);
  context.lineJoin = "round";
  context.lineCap = "round";
  context.lineWidth = STROKE_WIDTH / zoom;
  context.globalAlpha = STROKE_ALPHA;
  context.strokeStyle = stroke.color;
  context.stroke();
  context.restore();
}

function drawAnimated(context: CanvasRenderingContext2D, item: RenderItem, animated: AnimationLooks, paint: () => void): void {
  const { offset, opacity } = animated.looks.get(item.id) ?? {};
  if (offset === undefined && opacity === undefined) {
    paint();
    return;
  }

  context.save();
  context.translate(offset?.x ?? 0, offset?.y ?? 0);
  context.globalAlpha = opacity ?? 1;
  paint();
  context.restore();
}

function drawMarquee(context: CanvasRenderingContext2D, [from, to]: readonly [Point, Point], zoom: number): void {
  context.save();
  context.setLineDash([MARQUEE_DASH / zoom, MARQUEE_DASH / zoom]);
  context.lineWidth = 1 / zoom;
  context.strokeStyle = SELECTION_COLOR;
  context.strokeRect(Math.min(from.x, to.x), Math.min(from.y, to.y), Math.abs(to.x - from.x), Math.abs(to.y - from.y));
  context.restore();
}

// In device pixels, each line centered on a pixel so it stays one pixel wide and crisp.
function drawGrid(context: CanvasRenderingContext2D, view: View, pixelRatio: number, period: number, color: string): void {
  const { width, height } = context.canvas;
  const lines = gridLines(view, pixelRatio, width, height, period);

  context.beginPath();
  for (const x of lines.xs) {
    context.moveTo(Math.floor(x) + 0.5, 0);
    context.lineTo(Math.floor(x) + 0.5, height);
  }
  for (const y of lines.ys) {
    context.moveTo(0, Math.floor(y) + 0.5);
    context.lineTo(width, Math.floor(y) + 0.5);
  }

  context.save();
  context.globalAlpha = GRID_ALPHA;
  context.lineWidth = 1;
  context.strokeStyle = color;
  context.stroke();
  context.restore();
}

function drawHandlesOf(context: CanvasRenderingContext2D, only: RenderItem, object: BoardObject | undefined, zoom: number): void {
  if (isPolygon(object)) {
    if (!object.rot && (only.kind === "room" || only.kind === "poi")) {
      drawHandles(context, only.outline, zoom);
      drawHandles(context, edgeMiddles(only.outline), zoom, EDGE_HANDLE_SIZE);
    }
  } else if (object && isResizable(object)) {
    drawHandles(context, only.corners, zoom);
  } else if (only.kind === "line") {
    drawHandles(context, only.ends, zoom);
    drawHandles(context, only.bends, zoom);
    if (only.bends.length < MAX_LINE_BENDS) {
      drawRings(context, only.middles, zoom);
    }
  }
}

// Round and open, so a handle that inserts a bend reads apart from the square handles of ends and bends.
function drawRings(context: CanvasRenderingContext2D, points: readonly Point[], zoom: number): void {
  context.save();
  context.fillStyle = FALLBACK_FILL;
  context.strokeStyle = SELECTION_COLOR;
  context.lineWidth = RING_LINE_WIDTH / zoom;

  for (const point of points) {
    context.beginPath();
    context.arc(point.x, point.y, RING_RADIUS / zoom, 0, 2 * Math.PI);
    context.fill();
    context.stroke();
  }

  context.restore();
}

function drawPolygonInProgress(context: CanvasRenderingContext2D, vertices: readonly Point[], zoom: number): void {
  context.beginPath();
  tracePath(context, vertices);
  context.lineWidth = SELECTION_LINE_WIDTH / zoom;
  context.strokeStyle = SELECTION_COLOR;
  context.stroke();

  drawHandles(context, vertices, zoom);
}

function drawHandles(context: CanvasRenderingContext2D, points: readonly Point[], zoom: number, handleSize = HANDLE_SIZE): void {
  const size = handleSize / zoom;

  context.fillStyle = FALLBACK_FILL;
  context.strokeStyle = SELECTION_COLOR;
  context.lineWidth = 1 / zoom;

  for (const point of points) {
    context.fillRect(point.x - size / 2, point.y - size / 2, size, size);
    context.strokeRect(point.x - size / 2, point.y - size / 2, size, size);
  }
}

// Under the objects, so each one covers the inner half of its halo and only a glow around it shows.
function drawHalos(context: CanvasRenderingContext2D, renderList: readonly RenderItem[], animated: AnimationLooks, zoom: number, color: string): void {
  context.save();
  context.lineJoin = "round";
  context.lineCap = "round";
  context.strokeStyle = color;

  for (const item of renderList) {
    const look = animated.looks.get(item.id);
    if (look?.halo === undefined) {
      continue;
    }

    const offset = look.offset ?? { x: 0, y: 0 };
    context.globalAlpha = look.halo;
    context.lineWidth = HALO_WIDTH / zoom + (item.kind === "line" ? item.width : 0);
    context.beginPath();
    context.save();
    context.translate(offset.x, offset.y);
    traceOutline(context, item);
    context.restore();
    context.stroke();
  }

  context.restore();
}

function drawGhosts(context: CanvasRenderingContext2D, animated: AnimationLooks, zoom: number, color: string): void {
  context.save();
  context.lineJoin = "round";
  context.strokeStyle = color;

  for (const ghost of animated.ghosts) {
    context.globalAlpha = ghost.alpha;
    context.lineWidth = GHOST_LINE_WIDTH / zoom + (ghost.item.kind === "line" ? ghost.item.width : 0);
    context.beginPath();
    traceOutline(context, ghost.item);
    context.stroke();
  }

  context.restore();
}

function traceOutline(context: CanvasRenderingContext2D, item: RenderItem): void {
  if (item.kind === "line") {
    tracePath(context, item.path);
  } else if ((item.kind === "room" || item.kind === "poi") && item.radii) {
    context.ellipse(item.center.x, item.center.y, item.radii.x, item.radii.y, (item.rot * Math.PI) / 180, 0, 2 * Math.PI);
  } else {
    tracePolygon(context, outlinePoints(item));
  }
}

// A line is marked along its path, a `point` POI around its dot, and anything else around its box.
function drawSelectionMark(context: CanvasRenderingContext2D, item: RenderItem, zoom: number): void {
  context.beginPath();
  if (item.kind === "line") {
    tracePath(context, item.path);
  } else if (item.kind === "poi" && item.radii) {
    traceOutline(context, item);
  } else {
    tracePolygon(context, item.corners);
  }

  context.lineWidth = SELECTION_LINE_WIDTH / zoom;
  context.strokeStyle = SELECTION_COLOR;
  context.stroke();
}

function colorOf(object: BoardObject | undefined): string | undefined {
  return object && "color" in object.props ? object.props.color : undefined;
}

// A room's fill is the backdrop, painted before the grid; its outline and label are painted with the objects after it ([UI-45]).
function drawRoomFill(context: CanvasRenderingContext2D, item: OutlinedItem, object: BoardObject | undefined): void {
  context.beginPath();
  traceOutline(context, item);
  context.fillStyle = colorOf(object) || FALLBACK_FILL;
  context.fill();
}

function drawItem(context: CanvasRenderingContext2D, item: RenderItem, object: BoardObject | undefined, images: ImageSource, palette: Palette): void {
  if (item.kind === "line") {
    drawLine(context, item, object, palette);
    return;
  }

  context.beginPath();
  traceOutline(context, item);

  if (item.kind !== "room") {
    context.fillStyle = colorOf(object) || FALLBACK_FILL;
    context.fill();
  }
  context.stroke();

  if (item.kind === "image" && object?.kind === "image") {
    drawImage(context, item.center, object, images.get(object.props?.file));
  }

  if (item.kind === "note" && object?.kind === "note") {
    drawNoteText(context, item, object);
  }

  if (item.kind !== "note" && item.label) {
    drawLabel(context, item.label, palette);
  }
}

function drawImage(context: CanvasRenderingContext2D, center: Point, object: BoardObject, image: CanvasImageSource | undefined): void {
  if (!image) {
    return;
  }

  context.save();
  context.translate(center.x, center.y);
  context.rotate(((object.rot || 0) * Math.PI) / 180);
  context.drawImage(image, -object.w / 2, -object.h / 2, object.w, object.h);
  context.restore();
}

function tracePath(context: CanvasRenderingContext2D, points: readonly Point[]): void {
  const [first, ...rest] = points;
  if (!first) {
    return;
  }

  context.moveTo(first.x, first.y);
  for (const point of rest) {
    context.lineTo(point.x, point.y);
  }
}

function tracePolygon(context: CanvasRenderingContext2D, vertices: readonly Point[]): void {
  tracePath(context, vertices);
  context.closePath();
}

// Ink with a paper halo, legible on an object's fill and on the bare board alike.
function drawLabel(context: CanvasRenderingContext2D, label: Pick<ItemLabel, "text" | "x" | "y" | "size">, palette: Palette): void {
  const size = label.size;

  context.save();
  setText(context, label, size, LABEL_FONT);
  context.textAlign = "center";
  context.textBaseline = "middle";

  context.lineJoin = "round";
  context.lineWidth = size * TEXT_SCALE * LABEL_HALO_RATIO;
  context.strokeStyle = palette.background;
  context.strokeText(label.text, 0, 0);

  context.fillStyle = palette.text;
  context.fillText(label.text, 0, 0);
  context.restore();
}

// A dotted line's dots are round and never thinner than DOT_MIN_PIXELS, so a hairline's still show.
function strokeDash(context: CanvasRenderingContext2D, item: LineItem): void {
  const pixel = context.lineWidth;

  context.lineJoin = "round";
  context.lineWidth = item.width;

  if (item.dash === "dashed") {
    context.lineCap = "butt";
    context.setLineDash([LINE_DASH_PIXELS.dash * pixel, LINE_DASH_PIXELS.gap * pixel]);
  } else if (item.dash === "dotted") {
    context.lineCap = "round";
    context.lineWidth = Math.max(item.width, DOT_MIN_PIXELS * pixel);
    context.setLineDash([0, context.lineWidth + LINE_DASH_PIXELS.dotGap * pixel]);
  } else {
    context.lineCap = "round";
  }

  context.stroke();
}

function drawLine(context: CanvasRenderingContext2D, item: LineItem, object: BoardObject | undefined, palette: Palette): void {
  context.save();
  context.beginPath();
  tracePath(context, item.path);
  context.strokeStyle = colorOf(object) || palette.outline;
  strokeDash(context, item);
  context.restore();

  if (item.label) {
    drawLabel(context, item.label, palette);
  }
}

function drawRule(context: CanvasRenderingContext2D, left: number, y: number, width: number, thickness: number): void {
  context.beginPath();
  context.moveTo(left, y);
  context.lineTo(left + width, y);
  context.lineWidth = thickness;
  context.stroke();
}

function drawNoteLine(context: CanvasRenderingContext2D, line: NoteLine, left: number, top: number, size: number, advance: number): void {
  for (const run of weightRuns(line, advance)) {
    context.save();
    setText(context, { x: left + run.x, y: top }, size, NOTE_FONT, run.bold || line.heading);
    context.fillText(run.text, 0, 0);
    context.restore();
  }
}

function drawNoteText(context: CanvasRenderingContext2D, item: NoteItem, object: BoardObject): void {
  context.save();
  context.translate(item.center.x, item.center.y);
  context.rotate((item.rot * Math.PI) / 180);

  const halfW = object.w / 2;
  const halfH = object.h / 2;

  context.save();
  context.beginPath();
  context.rect(-halfW + NOTE_PADDING, -halfH + NOTE_PADDING, item.textWidth, item.textHeight);
  context.clip();

  const left = -halfW + NOTE_PADDING;
  let top = -halfH + NOTE_PADDING;
  context.fillStyle = NOTE_TEXT_COLOR;
  context.strokeStyle = NOTE_TEXT_COLOR;
  context.textBaseline = "top";
  for (const line of item.lines) {
    if (line.rule) {
      drawRule(context, left, top + line.height / 2, item.textWidth, item.size * RULE_WIDTH_RATIO);
    } else {
      drawNoteLine(context, line, left, top, line.heading ? headingSize(item.size) : item.size, line.heading ? item.headingAdvance : item.advance);
    }
    top += line.height;
  }
  context.restore();

  if (item.clipped) {
    context.fillStyle = CLIP_MARK_COLOR;
    context.beginPath();
    context.moveTo(halfW, halfH);
    context.lineTo(halfW - CLIP_MARK_SIZE, halfH);
    context.lineTo(halfW, halfH - CLIP_MARK_SIZE);
    context.closePath();
    context.fill();
  }

  context.restore();
}
