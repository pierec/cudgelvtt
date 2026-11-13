// Painting a render list onto a canvas; it positions nothing that layout has not.

import { edgeMiddles } from "../domain/geometry";
import type { Objects } from "../domain/geometry";
import { isPolygon, isResizable } from "../domain/model";
import type { View } from "../domain/view";
import type { BoardObject, Point } from "../domain/wire";
import { gridLines } from "./grid";
import { outlinePoints } from "./layout";
import type { ItemLabel, LineItem, NoteItem, RenderItem } from "./layout";
import type { Palette } from "./palette";
import { labelPlate } from "./plate";
import { FALLBACK_FILL, LINE_LABEL_SIZE, NOTE_PADDING, ROOM_LABEL_SIZE, SELECTION_COLOR } from "./style";

const SELECTION_LINE_WIDTH = 3;
const NOTE_TEXT_COLOR = "#1a1a1a";
const GRID_ALPHA = 0.14;
const CLIP_MARK_COLOR = "#c0392b";
const NOTE_FONT = "sans-serif";
const HANDLE_SIZE = 8;
const EDGE_HANDLE_SIZE = 6;
const CLIP_MARK_SIZE = 6;

export interface ImageSource {
  get(file: string): CanvasImageSource | undefined;
}

export interface LabelText extends Point {
  text: string;
}

export function noteMeasurer(context: CanvasRenderingContext2D): (text: string, size: number) => number {
  return (text, size) => {
    context.font = `${size}px ${NOTE_FONT}`;
    return context.measureText(text).width;
  };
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

// `drawing` is the vertices of the polygon being drawn, if any; `sizeReadout` the size text to show, if any.
export function draw(
  context: CanvasRenderingContext2D,
  pixelRatio: number,
  view: View,
  palette: Palette,
  gridPeriod: number,
  renderList: readonly RenderItem[],
  objects: Objects,
  selection: readonly string[],
  images: ImageSource,
  drawing?: readonly Point[] | null,
  sizeReadout?: LabelText | null,
): void {
  const canvas = context.canvas;

  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = palette.background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  drawGrid(context, view, pixelRatio, gridPeriod, palette.grid);

  const scale = pixelRatio * view.zoom;
  context.setTransform(scale, 0, 0, scale, pixelRatio * view.x, pixelRatio * view.y);
  context.lineWidth = 1 / view.zoom;
  context.strokeStyle = palette.outline;

  for (const item of renderList) {
    drawItem(context, item, objects.get(item.id), images, palette);
  }

  for (const item of renderList.filter((candidate) => selection.includes(candidate.id))) {
    drawSelectionMark(context, item, view.zoom);
  }

  const only = selection.length === 1 ? renderList.find((item) => item.id === selection[0]) : undefined;
  if (only) {
    drawHandlesOf(context, only, objects.get(only.id), view.zoom);
  }

  if (drawing && drawing.length > 0) {
    drawPolygonInProgress(context, drawing, view.zoom);
  }

  if (sizeReadout) {
    drawLabel(context, sizeReadout, ROOM_LABEL_SIZE, palette);
  }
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
    if (!object.rot && (only.kind === "room" || only.kind === "shape")) {
      drawHandles(context, only.outline, zoom);
      drawHandles(context, edgeMiddles(only.outline), zoom, EDGE_HANDLE_SIZE);
    }
  } else if (object && isResizable(object)) {
    drawHandles(context, only.corners, zoom);
  } else if (only.kind === "line") {
    drawHandles(context, only.ends, zoom);
  }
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

function drawSelectionMark(context: CanvasRenderingContext2D, item: RenderItem, zoom: number): void {
  context.beginPath();
  if (item.kind === "line") {
    tracePath(context, item.path);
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

function drawItem(context: CanvasRenderingContext2D, item: RenderItem, object: BoardObject | undefined, images: ImageSource, palette: Palette): void {
  if (item.kind === "line") {
    drawLine(context, item, object, palette);
    return;
  }

  context.beginPath();
  if ((item.kind === "room" || item.kind === "shape") && item.radii) {
    context.ellipse(item.center.x, item.center.y, item.radii.x, item.radii.y, (item.rot * Math.PI) / 180, 0, 2 * Math.PI);
  } else {
    tracePolygon(context, outlinePoints(item));
  }

  context.fillStyle = colorOf(object) || FALLBACK_FILL;
  context.fill();
  context.stroke();

  if (item.kind === "image" && object?.kind === "image") {
    drawImage(context, item.center, object, images.get(object.props?.file));
  }

  if (item.kind === "note" && object?.kind === "note") {
    drawNoteText(context, item, object);
  }

  if (item.kind !== "note" && item.kind !== "image" && item.label) {
    drawLabel(context, item.label, ROOM_LABEL_SIZE, palette);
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

// Ink on a bone plate, legible on an object's fill and on the bare board alike.
function drawLabel(context: CanvasRenderingContext2D, label: Pick<ItemLabel, "text" | "x" | "y">, size: number, palette: Palette): void {
  context.save();
  context.font = `${size}px ${NOTE_FONT}`;

  const plate = labelPlate(label, context.measureText(label.text).width, size);
  context.fillStyle = palette.plate;
  context.fillRect(plate.x, plate.y, plate.w, plate.h);

  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = palette.text;
  context.fillText(label.text, label.x, label.y);
  context.restore();
}

function drawLine(context: CanvasRenderingContext2D, item: LineItem, object: BoardObject | undefined, palette: Palette): void {
  const hairline = context.lineWidth;

  context.save();
  context.beginPath();
  tracePath(context, item.path);
  context.lineJoin = "round";
  context.lineWidth = item.width + 2 * hairline;
  context.strokeStyle = palette.outline;
  context.stroke();
  context.lineWidth = item.width;
  context.strokeStyle = colorOf(object) || palette.outline;
  context.stroke();
  context.restore();

  if (item.label) {
    drawLabel(context, item.label, LINE_LABEL_SIZE, palette);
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

  context.fillStyle = NOTE_TEXT_COLOR;
  context.font = `${item.size}px ${NOTE_FONT}`;
  context.textBaseline = "top";
  item.lines.forEach((line, index) => {
    context.fillText(line.text, -halfW + NOTE_PADDING, -halfH + NOTE_PADDING + index * item.lineHeight);
  });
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
