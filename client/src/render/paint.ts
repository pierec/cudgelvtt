// Painting a render list onto a canvas; it positions nothing that layout has not.

import type { GridGuide, Objects } from "../domain/geometry";
import type { Cell } from "../domain/scale";
import { PX_PER_UNIT, viewScale } from "../domain/view";
import type { View } from "../domain/view";
import { NO_MARKS } from "../domain/unconfirmed";
import type { UnconfirmedMarks } from "../domain/unconfirmed";
import { isFilledContainer } from "../domain/wire";
import type { BoardObject, Point } from "../domain/wire";
import type { AnimationLooks, ObjectLook } from "./animation/frame";
import type { BeckonGlow } from "./beckon";
import { contrastRatio } from "./contrast";
import { gridLines, paintHexGrid } from "./grid";
import type { Handle } from "./handles";
import { placedIconOutline } from "./icons";
import { noteLineAdvance, outlinePoints } from "./layout";
import type { LabelLine } from "./label-text";
import type { FrameItem, ImageItem, ItemIcon, ItemLabel, LineItem, NoteItem, RenderItem, TextMeasure } from "./layout";
import { lineSize, weightRuns } from "./note-text";
import type { LabelText, Overlay, RulerShown, StrokeShown } from "./overlay";
import type { Palette } from "./palette";
import { FALLBACK_FILL, LINE_DASH_PIXELS, NOTE_FONT, NOTE_PADDING, POI_LABEL_SIZE, SELECTION_COLOR, SIZE_READOUT_PIXELS } from "./style";

const SELECTION_LINE_WIDTH = 3;
const NOTE_TEXT_COLOR = "#1a1a1a";
const LABEL_HALO_RATIO = 0.25;
// A sized POI's ink icon gets a paper halo only on a fill it contrasts with less than this, the WCAG
// minimum for graphics; the halo is this share of a POI label's, the same world width at every icon size.
const ICON_HALO_CONTRAST = 3;
const ICON_HALO_LABEL_SHARE = 0.6;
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
const CULL_SLACK_PIXELS = 16;
export const CHANGED_ALPHA = 0.55;
export const DELETING_ALPHA = 0.22;
const MARK_LINE_WIDTH = 2;
const MARK_DASH_PIXELS = [6, 4];
const MARK_GAP_PIXELS = 3;
const SPOT_RADIUS = 9;
const SPOT_LINE_WIDTH = 2;
const MARKER_PULSE_MS = 1600;
const MARKER_GLYPH_WIDTH = 1.5;
const LEGEND_EDGE_ALPHA = 0.55;
const LEGEND_GLYPH_LINE_WIDTH = 1.2;
const LEGEND_SQUARE_RATIO = 0.8;

export { createImageCache } from "./image-cache";
export type { ImageSource } from "./image-cache";
import type { ImageSource } from "./image-cache";

// Text is set at its size in CSS pixels at 100% and scaled down into the world, since a browser sets a font of a few
// pixels with rounded advances that no longer match the glyphs once the view scales them up.
const TEXT_SCALE = PX_PER_UNIT;

export function noteMeasurer(context: CanvasRenderingContext2D): TextMeasure {
  return (text, size, face) => {
    context.font = `${face === "bold" ? "bold " : ""}${size * TEXT_SCALE}px ${face === "mono" ? NOTE_FONT : LABEL_FONT}`;
    return context.measureText(text).width / TEXT_SCALE;
  };
}

// Sets the font and moves the origin to `at`, at the scale text is set in; the caller saves and restores the context.
function setText(context: CanvasRenderingContext2D, at: Point, size: number, face: string, bold = false): void {
  context.translate(at.x, at.y);
  context.scale(1 / TEXT_SCALE, 1 / TEXT_SCALE);
  context.font = `${bold ? "bold " : ""}${size * TEXT_SCALE}px ${face}`;
}

// What the board is: the objects laid out, and how and where they are viewed.
export interface Scene {
  pixelRatio: number;
  grid: GridGuide;
  view: View;
  palette: Palette;
  renderList: readonly RenderItem[];
  objects: Objects;
  images: ImageSource;
  // The objects marked for work the server has not confirmed; none when absent.
  unconfirmed?: UnconfirmedMarks;
  // The moment painted, which a pulsing drop-point marker follows.
  now?: number;
}

// What this seat alone shows over the board, never moved by an animation: the selection, and the interaction's overlay.
// `drawing` is the vertices of the polygon being drawn, if any; `sizeReadout` the size text to show, if any; `marquee`
// the two corners of the rectangle being dragged to select by, if any ([UI-36]); `handles` those of the one selected
// object; `beckons` the lit beckon targets, as they pulse now.
export interface Overlays extends Overlay {
  selection: readonly string[];
  beckons?: BeckonGlow;
}

export function draw(context: CanvasRenderingContext2D, scene: Scene, overlays: Overlays, animated: AnimationLooks): void {
  const { pixelRatio, view, grid, palette, renderList, objects, images, unconfirmed = NO_MARKS, now = 0 } = scene;
  const { selection, handles, drawing, sizeReadout, marquee, stroke, ruler, beckons } = overlays;
  const canvas = context.canvas;
  const zoom = viewScale(view);
  const scale = pixelRatio * zoom;
  const worldTransform = () => context.setTransform(scale, 0, 0, scale, pixelRatio * view.x, pixelRatio * view.y);

  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = palette.background;
  context.fillRect(0, 0, canvas.width, canvas.height);

  const shown = renderList.filter(onScreen(visibleWorld(view, pixelRatio, canvas), zoom, animated));
  const alphaOf = (item: RenderItem): number => {
    const { alpha } = markLook(unconfirmed, item.id);

    return item.kind === "image" && item.marker?.pulsing ? pulsedAlpha(alpha, now) : alpha;
  };

  worldTransform();
  for (const item of shown) {
    if (isFilledContainer(item.kind)) {
      drawAnimated(context, item, animated, () => drawContainerFill(context, item, objects.get(item.id)), alphaOf(item));
    }
  }

  context.setTransform(1, 0, 0, 1, 0, 0);
  drawGrid(context, view, pixelRatio, grid, palette.grid);

  worldTransform();
  context.lineWidth = 1 / zoom;
  context.strokeStyle = palette.outline;

  drawHalos(context, shown, withBeckonHalos(animated, beckons), zoom, palette.highlight);

  for (const item of shown) {
    drawAnimated(context, item, animated, () => drawItem(context, item, objects.get(item.id), images, palette, zoom), alphaOf(item));
  }

  drawMarks(context, shown, unconfirmed, zoom, palette);
  drawGhosts(context, animated, zoom, palette.outline);

  if (beckons) {
    drawSpots(context, beckons.spots, zoom, palette.highlight);
  }

  for (const item of renderList.filter((candidate) => selection.includes(candidate.id))) {
    drawSelectionMark(context, item, objects.get(item.id), zoom);
    if (item.kind === "frame") {
      drawFrameLabel(context, item, objects.get(item.id), palette, 1 / zoom);
    }
  }

  drawHandlesOf(context, handles, zoom);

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

  if (ruler) {
    drawRuler(context, ruler, zoom, palette);
  }
}

function drawRuler(context: CanvasRenderingContext2D, { from, to }: RulerShown, zoom: number, palette: Palette): void {
  context.save();
  context.globalAlpha = 0.65;
  context.strokeStyle = palette.text;
  context.lineWidth = 1 / zoom;
  context.setLineDash([6 / zoom, 4 / zoom]);
  context.beginPath();
  context.moveTo(from.x, from.y);
  context.lineTo(to.x, to.y);
  context.stroke();
  context.setLineDash([]);

  for (const at of [from, to]) {
    context.beginPath();
    context.arc(at.x, at.y, 2 / zoom, 0, 2 * Math.PI);
    context.stroke();
  }

  context.restore();
}

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

// The world the canvas shows.
function visibleWorld(view: View, pixelRatio: number, canvas: { width: number; height: number }): Bounds {
  const scale = viewScale(view);
  const left = -view.x / scale;
  const top = -view.y / scale;

  return { left, top, right: left + canvas.width / pixelRatio / scale, bottom: top + canvas.height / pixelRatio / scale };
}

// Whether any of an item, its label or the strokes around it can fall on the canvas; an animated item is always
// drawn, since its look may move it.
function onScreen(world: Bounds, zoom: number, animated: AnimationLooks): (item: RenderItem) => boolean {
  const slack = CULL_SLACK_PIXELS / zoom;

  return (item) => {
    if (animated.looks.has(item.id)) {
      return true;
    }

    const bounds = itemBounds(item);

    return bounds.right + slack >= world.left && bounds.left - slack <= world.right && bounds.bottom + slack >= world.top && bounds.top - slack <= world.bottom;
  };
}

function itemBounds(item: RenderItem): Bounds {
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  const include = (x: number, y: number): void => {
    bounds.left = Math.min(bounds.left, x);
    bounds.right = Math.max(bounds.right, x);
    bounds.top = Math.min(bounds.top, y);
    bounds.bottom = Math.max(bounds.bottom, y);
  };

  for (const corner of item.corners) {
    include(corner.x, corner.y);
  }

  if ("outline" in item) {
    for (const vertex of item.outline) {
      include(vertex.x, vertex.y);
    }
    if (item.radii) {
      const reach = Math.max(item.radii.x, item.radii.y);
      include(item.center.x - reach, item.center.y - reach);
      include(item.center.x + reach, item.center.y + reach);
    }
  }

  if (item.kind !== "note" && item.label) {
    const { x, y, size, width, height } = item.label;
    include(x - width / 2 - size, y - height / 2 - size / 2);
    include(x + width / 2 + size, y + height / 2 + size / 2);
  }

  return bounds;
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

function drawAnimated(context: CanvasRenderingContext2D, item: RenderItem, animated: AnimationLooks, paint: () => void, alpha = 1): void {
  const { offset, opacity } = animated.looks.get(item.id) ?? {};
  if (offset === undefined && opacity === undefined && alpha === 1) {
    paint();
    return;
  }

  context.save();
  context.translate(offset?.x ?? 0, offset?.y ?? 0);
  context.globalAlpha = (opacity ?? 1) * alpha;
  paint();
  context.restore();
}

export interface MarkLook {
  alpha: number;
  rule: "unconfirmed" | "withdrawn" | null;
}

// An object marked changed is faded and ruled in wet ink; one marked deleting is a faint ghost ruled in blood.
export function markLook(marks: UnconfirmedMarks, id: string): MarkLook {
  if (marks.deleting.has(id)) {
    return { alpha: DELETING_ALPHA, rule: "withdrawn" };
  }

  if (marks.changed.has(id)) {
    return { alpha: CHANGED_ALPHA, rule: "unconfirmed" };
  }

  return { alpha: 1, rule: null };
}

// Each marked object is ruled with a dashed line just outside its outline, or along its path for a line.
function drawMarks(context: CanvasRenderingContext2D, items: readonly RenderItem[], marks: UnconfirmedMarks, zoom: number, palette: Palette): void {
  if (marks.changed.size === 0 && marks.deleting.size === 0) {
    return;
  }

  context.save();
  context.lineJoin = "round";
  context.lineWidth = MARK_LINE_WIDTH / zoom;
  context.setLineDash(MARK_DASH_PIXELS.map((length) => length / zoom));

  for (const item of items) {
    const { rule } = markLook(marks, item.id);
    if (rule === null) {
      continue;
    }

    context.strokeStyle = palette[rule];
    context.beginPath();
    traceMarkOutline(context, item, (MARK_GAP_PIXELS + MARK_LINE_WIDTH / 2) / zoom);
    context.stroke();
  }

  context.restore();
}

function traceMarkOutline(context: CanvasRenderingContext2D, item: RenderItem, gap: number): void {
  if (item.kind === "line") {
    tracePath(context, item.path);
  } else if ((item.kind === "room" || item.kind === "poi") && item.radii) {
    context.ellipse(item.center.x, item.center.y, item.radii.x + gap, item.radii.y + gap, (item.rot * Math.PI) / 180, 0, 2 * Math.PI);
  } else {
    tracePolygon(context, grown(outlinePoints(item), item.center, gap));
  }
}

// Each vertex pushed `gap` further from `center`.
function grown(vertices: readonly Point[], center: Point, gap: number): Point[] {
  return vertices.map((vertex) => {
    const dx = vertex.x - center.x;
    const dy = vertex.y - center.y;
    const length = Math.hypot(dx, dy) || 1;

    return { x: vertex.x + (dx / length) * gap, y: vertex.y + (dy / length) * gap };
  });
}

function drawMarquee(context: CanvasRenderingContext2D, [from, to]: readonly [Point, Point], zoom: number): void {
  context.save();
  context.setLineDash([MARQUEE_DASH / zoom, MARQUEE_DASH / zoom]);
  context.lineWidth = 1 / zoom;
  context.strokeStyle = SELECTION_COLOR;
  context.strokeRect(Math.min(from.x, to.x), Math.min(from.y, to.y), Math.abs(to.x - from.x), Math.abs(to.y - from.y));
  context.restore();
}

function drawGrid(context: CanvasRenderingContext2D, view: View, pixelRatio: number, grid: GridGuide, color: string): void {
  const { width, height } = context.canvas;
  context.save();
  context.globalAlpha = GRID_ALPHA;
  context.lineWidth = 1;

  if (grid.kind === "hex") {
    paintHexGrid(context, view, pixelRatio, grid, color);
  } else {
    const lines = gridLines(view, pixelRatio, width, height, grid.period);
    context.beginPath();
    // Square lines sit on pixel centers so they stay one pixel wide and crisp.
    for (const x of lines.xs) {
      context.moveTo(Math.floor(x) + 0.5, 0);
      context.lineTo(Math.floor(x) + 0.5, height);
    }
    for (const y of lines.ys) {
      context.moveTo(0, Math.floor(y) + 0.5);
      context.lineTo(width, Math.floor(y) + 0.5);
    }
    context.strokeStyle = color;
    context.stroke();
  }

  context.restore();
}

function drawHandlesOf(context: CanvasRenderingContext2D, handles: readonly Handle[], zoom: number): void {
  const at = (...roles: Handle["role"][]): Point[] => handles.filter((handle) => roles.includes(handle.role)).map((handle) => handle.at);

  drawHandles(context, at("corner", "vertex", "end", "bend"), zoom);
  drawHandles(context, at("edge"), zoom, EDGE_HANDLE_SIZE);
  drawRings(context, at("span"), zoom);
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

// A beckoned object glows with the changed-object halo, the brighter of the two when it is also animated.
function withBeckonHalos(animated: AnimationLooks, beckons: BeckonGlow | undefined): AnimationLooks {
  if (!beckons || beckons.halos.size === 0) {
    return animated;
  }

  const looks = new Map<string, ObjectLook>(animated.looks);
  for (const [id, halo] of beckons.halos) {
    const look = looks.get(id);
    looks.set(id, { ...look, halo: Math.max(look?.halo ?? 0, halo) });
  }

  return { looks, ghosts: animated.ghosts };
}

// A beckoned point is a small ring in flame, in the pulsing glow of the changed-object halo.
function drawSpots(context: CanvasRenderingContext2D, spots: BeckonGlow["spots"], zoom: number, color: string): void {
  context.save();
  context.strokeStyle = color;

  for (const spot of spots) {
    context.beginPath();
    context.arc(spot.x, spot.y, SPOT_RADIUS / zoom, 0, 2 * Math.PI);
    context.globalAlpha = spot.halo;
    context.lineWidth = HALO_WIDTH / zoom;
    context.stroke();
    context.globalAlpha = 1;
    context.lineWidth = SPOT_LINE_WIDTH / zoom;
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
    traceStrokes(context, item);
    traceTicks(context, item);
  } else if ((item.kind === "room" || item.kind === "poi") && item.radii) {
    context.ellipse(item.center.x, item.center.y, item.radii.x, item.radii.y, (item.rot * Math.PI) / 180, 0, 2 * Math.PI);
  } else {
    tracePolygon(context, outlinePoints(item));
  }
}

// A line is marked along its path, a `point` POI around its dot or icon circle, and anything else around its box.
function drawSelectionMark(context: CanvasRenderingContext2D, item: RenderItem, object: BoardObject | undefined, zoom: number): void {
  context.beginPath();
  if (item.kind === "line") {
    tracePath(context, item.path);
  } else if (object?.kind === "poi" && object.props.shape === "point") {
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

// Filled containers are the backdrop; their outlines and labels are painted after the guide ([UI-45]).
function drawContainerFill(context: CanvasRenderingContext2D, item: RenderItem, object: BoardObject | undefined): void {
  context.beginPath();
  traceOutline(context, item);
  context.fillStyle = colorOf(object) || FALLBACK_FILL;
  context.fill();
}

// A pulsing drop-point marker breathes between its `alpha` and full strength ([UI-99l]).
export function pulsedAlpha(alpha: number, now: number): number {
  const wave = (1 + Math.cos((2 * Math.PI * now) / MARKER_PULSE_MS)) / 2;

  return alpha + (1 - alpha) * wave;
}

function drawItem(context: CanvasRenderingContext2D, item: RenderItem, object: BoardObject | undefined, images: ImageSource, palette: Palette, zoom: number): void {
  if (item.kind === "line") {
    drawLine(context, item, object, palette, 1 / zoom);
    return;
  }

  if (item.kind === "frame") {
    drawFrameBorder(context, item, object, palette, 1 / zoom);
    drawFrameLabel(context, item, object, palette, 1 / zoom);
    drawScaleLegend(context, item, object, palette, 1 / zoom);
    return;
  }

  if (item.kind === "image" && item.marker) {
    drawImageMarker(context, item, palette, zoom);
    return;
  }

  const icon = item.kind === "poi" ? item.icon : undefined;
  const point = object?.kind === "poi" && object.props.shape === "point";

  if (icon && point) {
    drawPointIcon(context, icon, colorOf(object) || FALLBACK_FILL);
  } else {
    context.beginPath();
    traceOutline(context, item);

    if (!isFilledContainer(item.kind)) {
      context.fillStyle = colorOf(object) || FALLBACK_FILL;
      context.fill();
    }
    context.stroke();
  }

  if (icon && !point) {
    drawInkIcon(context, icon, colorOf(object) || FALLBACK_FILL, palette);
  }

  if (item.kind === "image" && object?.kind === "image") {
    drawImage(context, item.center, object, images.get(object.props?.file));
  }

  if (item.kind === "note" && object?.kind === "note") {
    drawNoteText(context, item, object);
  }

  if (item.kind !== "note" && item.label) {
    drawItemLabel(context, item.label, palette, 1 / zoom);
  }
}

// A drop-point marker is a small card boxed like a room or a POI, holding a picture glyph (a frame, a hill and a sun) in
// label ink, as a POI holds its icon; its label hangs below it.
function drawImageMarker(context: CanvasRenderingContext2D, item: ImageItem, palette: Palette, zoom: number): void {
  const [topLeft, topRight] = item.corners;
  const side = topRight.x - topLeft.x;
  const at = (u: number, v: number): Point => ({ x: topLeft.x + u * side, y: topLeft.y + v * side });

  context.save();
  context.beginPath();
  tracePolygon(context, item.corners);
  context.fillStyle = FALLBACK_FILL;
  context.fill();
  context.strokeStyle = palette.outline;
  context.lineWidth = 1 / zoom;
  context.stroke();

  context.beginPath();
  tracePolygon(context, [at(0.2, 0.24), at(0.8, 0.24), at(0.8, 0.76), at(0.2, 0.76)]);
  context.strokeStyle = palette.text;
  context.lineWidth = MARKER_GLYPH_WIDTH / zoom;
  context.lineJoin = "round";
  context.stroke();

  context.beginPath();
  tracePolygon(context, [at(0.2, 0.76), at(0.41, 0.46), at(0.54, 0.6), at(0.63, 0.53), at(0.8, 0.76)]);
  context.fillStyle = palette.text;
  context.fill();

  const sun = at(0.65, 0.4);
  context.beginPath();
  context.arc(sun.x, sun.y, side * 0.065, 0, 2 * Math.PI);
  context.fill();
  context.restore();

  if (item.label) {
    drawItemLabel(context, item.label, palette, 1 / zoom);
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

// Ink with a paper halo, legible on an object's fill, the bare board and a frame's border alike; a frame's label takes the
// frame's ink.
function drawLabel(context: CanvasRenderingContext2D, label: Pick<ItemLabel, "text" | "x" | "y" | "size">, palette: Palette, ink = palette.text): void {
  drawLabelLine(context, label, palette.background, "halo", 0);
  drawLabelLine(context, label, ink, "ink", 0);
}

// Every halo goes first, so none cuts into another line's ink. A rule is a CSS pixel thick, `pixel` being the world
// size of one, never heavier than a note's rule at its size, and haloed like the text.
function drawItemLabel(context: CanvasRenderingContext2D, label: ItemLabel, palette: Palette, pixel: number, ink = palette.text): void {
  for (const line of label.lines) {
    drawLabelLine(context, line, palette.background, "halo", pixel);
  }

  for (const line of label.lines) {
    drawLabelLine(context, line, ink, "ink", pixel);
  }
}

function drawLabelLine(context: CanvasRenderingContext2D, line: Pick<LabelLine, "text" | "x" | "y" | "size"> & Partial<LabelLine>, color: string, pass: "halo" | "ink", pixel: number): void {
  const size = line.size;
  const halo = size * LABEL_HALO_RATIO;

  if (line.rule) {
    const thickness = Math.min(pixel, size * RULE_WIDTH_RATIO);
    drawLabelRule(context, line, pass === "halo" ? thickness + halo : thickness, color, pass === "halo" ? "round" : "butt");
    return;
  }

  const whollyBold = line.bold?.some(([from, to]) => from === 0 && to === line.text.length) ?? false;
  const runs = line.runs ?? [{ text: line.text, x: 0, bold: whollyBold }];
  const centered = line.runs === undefined;

  context.save();
  setText(context, line, size, LABEL_FONT);
  context.textAlign = centered ? "center" : "left";
  context.textBaseline = "middle";
  context.lineJoin = "round";
  context.lineWidth = size * TEXT_SCALE * LABEL_HALO_RATIO;
  context.strokeStyle = color;
  context.fillStyle = color;

  const left = -((line.width ?? 0) / 2) * TEXT_SCALE;
  for (const run of runs) {
    context.font = `${run.bold ? "bold " : ""}${size * TEXT_SCALE}px ${LABEL_FONT}`;
    const x = centered ? 0 : left + run.x * TEXT_SCALE;

    if (pass === "halo") {
      context.strokeText(run.text, x, 0);
    } else {
      context.fillText(run.text, x, 0);
    }
  }

  context.restore();
}

function drawLabelRule(context: CanvasRenderingContext2D, line: Pick<LabelLine, "x" | "y"> & Partial<LabelLine>, thickness: number, color: string, cap: CanvasLineCap): void {
  const half = (line.width ?? 0) / 2;

  context.save();
  context.beginPath();
  context.moveTo(line.x - half, line.y);
  context.lineTo(line.x + half, line.y);
  context.lineWidth = thickness;
  context.lineCap = cap;
  context.strokeStyle = color;
  context.stroke();
  context.restore();
}

// A dotted line's dots are round and never thinner than DOT_MIN_PIXELS, so a hairline's still show. `pixel` is the
// world size of a CSS pixel.
function strokeDash(context: CanvasRenderingContext2D, item: Pick<LineItem, "width" | "dash">, pixel: number): void {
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

// A frame is its border alone, with no fill. `pixel` is the world size of a CSS pixel.
function drawFrameBorder(context: CanvasRenderingContext2D, item: FrameItem, object: BoardObject | undefined, palette: Palette, pixel: number): void {
  context.save();
  context.beginPath();
  tracePolygon(context, item.corners);
  context.strokeStyle = colorOf(object) || palette.outline;
  strokeDash(context, item, pixel);
  context.restore();
}

// Whether ink on `fill` falls short of the contrast an icon needs; a color that cannot be judged gets the halo.
export function needsIconHalo(fill: string, ink: string): boolean {
  return (contrastRatio(fill, ink) ?? 0) < ICON_HALO_CONTRAST;
}

function traceIcon(context: CanvasRenderingContext2D, icon: ItemIcon): void {
  const outline = placedIconOutline(icon.shape, icon, icon.size / 2);

  context.beginPath();
  if ("radius" in outline) {
    context.arc(icon.x, icon.y, outline.radius, 0, 2 * Math.PI);
  } else {
    tracePolygon(context, outline.polygon);
  }
}

// A `point` POI's icon, in place of its dot and drawn as it: filled with the POI's color and outlined in ink ([UI-31j]).
function drawPointIcon(context: CanvasRenderingContext2D, icon: ItemIcon, color: string): void {
  context.save();
  traceIcon(context, icon);
  context.lineJoin = "round";
  context.fillStyle = color;
  context.fill();
  context.stroke();
  context.restore();
}

// A sized POI's icon, a silhouette in the label ink ([UI-31f]), over a thin paper halo where its `fill` is
// too dark for the ink to read.
function drawInkIcon(context: CanvasRenderingContext2D, icon: ItemIcon, fill: string, palette: Palette): void {
  context.save();
  traceIcon(context, icon);

  if (needsIconHalo(fill, palette.text)) {
    context.lineJoin = "round";
    context.lineWidth = POI_LABEL_SIZE * LABEL_HALO_RATIO * ICON_HALO_LABEL_SHARE;
    context.strokeStyle = palette.background;
    context.stroke();
  }

  context.fillStyle = palette.text;
  context.fill();
  context.restore();
}

// A frame's label is drawn as every label is, in the frame's ink, over a patch of paper reaching a halo past its box: a border may
// run through the label wherever it is dragged, and a halo traced around the glyphs alone leaves it showing between
// letters and words. A selected frame's label is drawn again over its selection mark, which runs along the border too.
function drawFrameLabel(context: CanvasRenderingContext2D, item: FrameItem, object: BoardObject | undefined, palette: Palette, pixel: number): void {
  const label = item.label;
  if (!label) {
    return;
  }

  drawLabelPatch(context, label, palette);
  drawItemLabel(context, label, palette, pixel, colorOf(object) || palette.text);
}

// A frame's scale legend, in the frame's ink on a patch of paper edged faintly in it: each entry a square or hex glyph
// and the scale beside it. `pixel` is the world size of a CSS pixel.
function drawScaleLegend(context: CanvasRenderingContext2D, item: FrameItem, object: BoardObject | undefined, palette: Palette, pixel: number): void {
  const { legend, legendBox: box } = item;
  if (!legend || !box) {
    return;
  }

  const ink = colorOf(object) || palette.text;
  const middle = box.y + box.height / 2;

  context.save();
  context.fillStyle = palette.background;
  context.fillRect(box.x, box.y, box.width, box.height);
  context.strokeStyle = ink;
  context.lineWidth = pixel;
  context.globalAlpha = LEGEND_EDGE_ALPHA;
  context.strokeRect(box.x + pixel / 2, box.y + pixel / 2, box.width - pixel, box.height - pixel);
  context.globalAlpha = 1;
  context.fillStyle = ink;
  context.lineWidth = LEGEND_GLYPH_LINE_WIDTH * pixel;
  context.lineJoin = "round";

  legend.forEach((entry, index) => {
    const start = box.starts[index] ?? box.x;

    traceLegendGlyph(context, entry.cell, { x: start + box.glyph / 2, y: middle }, box.glyph / 2);
    context.stroke();

    context.save();
    setText(context, { x: start + box.glyph + box.gap, y: middle }, box.size, LABEL_FONT);
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.fillText(entry.text, 0, 0);
    context.restore();
  });

  context.restore();
}

// A square, or a flat-top hex, `radius` from `center` to its corners across.
function traceLegendGlyph(context: CanvasRenderingContext2D, cell: Cell, center: Point, radius: number): void {
  context.beginPath();

  if (cell === "square") {
    const half = radius * LEGEND_SQUARE_RATIO;
    context.rect(center.x - half, center.y - half, 2 * half, 2 * half);
    return;
  }

  tracePolygon(context, Array.from({ length: 6 }, (_, corner) => ({ x: center.x + radius * Math.cos((Math.PI / 3) * corner), y: center.y + radius * Math.sin((Math.PI / 3) * corner) })));
}

function drawLabelPatch(context: CanvasRenderingContext2D, label: ItemLabel, palette: Palette): void {
  const halo = label.size * LABEL_HALO_RATIO;

  context.save();
  context.fillStyle = palette.background;
  context.fillRect(label.x - label.width / 2 - halo, label.y - label.height / 2 - halo, label.width + 2 * halo, label.height + 2 * halo);
  context.restore();
}

// A line's stroke, or its two rails in place of it ([LINE-8]).
function traceStrokes(context: CanvasRenderingContext2D, item: LineItem): void {
  for (const stroke of item.rails ?? [item.path]) {
    tracePath(context, stroke);
  }
}

function traceTicks(context: CanvasRenderingContext2D, item: LineItem): void {
  for (const tick of item.ticks ?? []) {
    tracePath(context, tick);
  }
}

// Rails take the line's dash; ticks are solid ([LINE-9]). `pixel` is the world size of a CSS pixel.
function drawLine(context: CanvasRenderingContext2D, item: LineItem, object: BoardObject | undefined, palette: Palette, pixel: number): void {
  context.save();
  context.beginPath();
  traceStrokes(context, item);
  context.strokeStyle = colorOf(object) || palette.outline;
  strokeDash(context, item, pixel);

  if (item.ticks) {
    context.beginPath();
    traceTicks(context, item);
    context.lineWidth = item.width;
    context.lineCap = "round";
    context.setLineDash([]);
    context.stroke();
  }

  context.restore();

  if (item.label && item.label.lines.length > 1) {
    drawLabelPatch(context, item.label, palette);
  }

  if (item.label) {
    drawItemLabel(context, item.label, palette, pixel);
  }
}

function drawRule(context: CanvasRenderingContext2D, left: number, y: number, width: number, thickness: number): void {
  context.beginPath();
  context.moveTo(left, y);
  context.lineTo(left + width, y);
  context.lineWidth = thickness;
  context.stroke();
}

function noteFont(size: number, bold: boolean): string {
  return `${bold ? "bold " : ""}${size * TEXT_SCALE}px ${NOTE_FONT}`;
}

// Every run of the note's text lines, set in text units under one transform, the font changed only between runs that
// differ in it, since setting a canvas font costs as much as drawing the run.
function drawNoteLines(context: CanvasRenderingContext2D, item: NoteItem, left: number, top: number): void {
  let font = "";
  let at = top;

  context.scale(1 / TEXT_SCALE, 1 / TEXT_SCALE);
  for (const line of item.lines) {
    if (!line.rule) {
      const size = lineSize(item.size, line);
      const start = left + (line.offset ?? 0);

      for (const run of weightRuns(line, noteLineAdvance(item, line))) {
        const next = noteFont(size, run.bold || line.heading === true);
        if (next !== font) {
          context.font = next;
          font = next;
        }
        context.fillText(run.text, (start + run.x) * TEXT_SCALE, at * TEXT_SCALE);
      }
    }
    at += line.height;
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
    }
    top += line.height;
  }
  drawNoteLines(context, item, left, -halfH + NOTE_PADDING);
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
