// The view, the render list derived from the objects to show, and drawing.

import { drawOrder, edgeMiddles, isPolygon, isResizable, labelAnchor, linePath, lineEnds, offsetLabel, outlineContains, pathLength, pointAlong, rotatedAround, worldAnchor, worldOutline } from "./model.js";

const FULL_ZOOM = 1;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const ZOOM_PER_WHEEL_UNIT = 0.001;
export const SELECTION_COLOR = "#1f6feb";
const SELECTION_LINE_WIDTH = 3;
const BOARD_COLOR = "#f4f1ea";
const OUTLINE_COLOR = "#3a3a3a";
export const FALLBACK_FILL = "#ffffff";
const TEXT_COLOR = "#1a1a1a";
const CLIP_MARK_COLOR = "#c0392b";
const NOTE_FONT = "sans-serif";
export const NOTE_PADDING = 4;
export const DEFAULT_NOTE_SIZE = 14;
export const LINE_HEIGHT_RATIO = 1.25;
const HANDLE_SIZE = 8;
const EDGE_HANDLE_SIZE = 6;
const ROOM_LABEL_SIZE = 16;
const LINE_LABEL_SIZE = 12;

// How close, in CSS pixels, a press must be to a corner to grab its resize handle.
export const HANDLE_REACH = 8;

// How far, in CSS pixels, beyond a line's drawn width a click still hits it.
export const LINE_REACH = 4;
const CLIP_MARK_SIZE = 6;

export function noteMeasurer(context) {
  return (text, size) => {
    context.font = `${size}px ${NOTE_FONT}`;
    return context.measureText(text).width;
  };
}

export function createView() {
  return { x: 0, y: 0, zoom: FULL_ZOOM };
}

export function worldToScreen(view, x, y) {
  return { x: x * view.zoom + view.x, y: y * view.zoom + view.y };
}

export function screenToWorld(view, x, y) {
  return { x: (x - view.x) / view.zoom, y: (y - view.y) / view.zoom };
}

export function zoomAt(view, screenX, screenY, wheelPixels) {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * Math.exp(-wheelPixels * ZOOM_PER_WHEEL_UNIT)));
  const world = screenToWorld(view, screenX, screenY);

  view.zoom = zoom;
  view.x = screenX - world.x * zoom;
  view.y = screenY - world.y * zoom;
}

// Back to one world unit per CSS pixel on whole-pixel offsets ([UI-1b]), keeping what is under
// the given screen point in place to the nearest pixel.
export function resetZoom(view, screenX, screenY) {
  const world = screenToWorld(view, screenX, screenY);

  view.zoom = FULL_ZOOM;
  view.x = Math.round(screenX - world.x);
  view.y = Math.round(screenY - world.y);
}

export function panBy(view, dx, dy) {
  view.x += dx;
  view.y += dy;
}

// The topmost entry under a world point. A line is hit within `lineReach` of its drawn width.
export function entryAt(renderList, point, lineReach = 0) {
  for (let index = renderList.length - 1; index >= 0; index -= 1) {
    const entry = renderList[index];
    if (entryHit(entry, point, lineReach)) {
      return entry;
    }
  }

  return undefined;
}

function entryHit(entry, point, lineReach) {
  if (entry.kind === "line") {
    return pathDistance(entry.path, point) <= entry.width / 2 + lineReach;
  }

  const outline = entry.radii ? { center: entry.center, rot: entry.rot, radii: entry.radii } : { polygon: entry.outline ?? entry.corners };

  return outlineContains(outline, point);
}

function pathDistance(path, point) {
  let nearest = Infinity;

  for (let index = 1; index < path.length; index += 1) {
    const a = path[index - 1];
    const b = path[index];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length));

    nearest = Math.min(nearest, Math.hypot(a.x + t * dx - point.x, a.y + t * dy - point.y));
  }

  return nearest;
}

// The corner of an entry whose handle lies within `reach` of the point, nearest first; -1 for none.
// The reach never exceeds half the distance from a corner to the center, so a small object keeps a body to grab.
export function handleAt(entry, point, reach) {
  const halfDiagonal = Math.hypot(entry.corners[0].x - entry.center.x, entry.corners[0].y - entry.center.y);
  let best = -1;
  let bestDistance = Math.min(reach, halfDiagonal / 2);

  entry.corners.forEach((corner, index) => {
    const distance = Math.hypot(corner.x - point.x, corner.y - point.y);
    if (distance <= bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });

  return best;
}

export function buildRenderList(objects, measure) {
  return drawOrder(objects).map((object) => renderEntry(object, objects, measure));
}

function renderEntry(object, objects, measure) {
  if (object.kind === "line") {
    return lineEntry(object, objects, measure);
  }

  const anchor = worldAnchor(object, objects);
  const center = { x: anchor.x + object.w / 2, y: anchor.y + object.h / 2 };

  const unrotated = [
    { x: anchor.x, y: anchor.y },
    { x: anchor.x + object.w, y: anchor.y },
    { x: anchor.x + object.w, y: anchor.y + object.h },
    { x: anchor.x, y: anchor.y + object.h },
  ];

  const entry = { id: object.id, kind: object.kind, center, corners: unrotated.map((corner) => rotatedAround(center, corner, object.rot)) };

  if (object.kind === "room") {
    return outlined(entry, object, objects, measure);
  }

  if (object.kind === "shape") {
    return outlined(entry, object, objects, measure);
  }

  if (object.kind === "feature") {
    return { ...entry, ...labelBelow(object, center, anchor, measure) };
  }

  return object.kind === "note" ? { ...entry, rot: object.rot || 0, ...layoutNote(object, measure) } : entry;
}

// A room's or shape's entry with its outline and its label on the outline's anchor ([UI-15b]).
function outlined(entry, object, objects, measure) {
  const outline = worldOutline(object, objects);

  return { ...entry, ...outlineOf(object, objects), ...labelOf(object, labelAnchor(outline, entry.center), ROOM_LABEL_SIZE, measure) };
}

// A feature's label, centered just below its box ([UI-31]).
function labelBelow(object, center, anchor, measure) {
  return labelOf(object, { x: center.x, y: anchor.y + object.h + ROOM_LABEL_SIZE }, ROOM_LABEL_SIZE, measure);
}

// The drawn label as `{text, x, y, size, width}`, centered on `at` moved by its offset ([UI-31c]); none for an
// empty label.
function labelOf(object, at, size, measure) {
  const text = String(object.props?.label ?? "");

  return text ? { label: { text, ...offsetLabel(object.props, at), size, width: measure(text, size) } } : {};
}

// The world vertices of an object's `shape` outline ([ROOM-10b], [ROOM-10f]) turned with it; an ellipse has none,
// only radii.
function outlineOf(object, objects) {
  const outline = worldOutline(object, objects);

  return outline.polygon ? { rot: outline.rot, outline: outline.polygon } : { rot: outline.rot, outline: [], radii: outline.radii };
}

// A line's resolved `ends` and drawn `path` ([UI-17], [UI-17e]); its `center` is the middle of the path, where its
// label sits ([UI-31b]), and its `corners` bound the path widened by half its width.
function lineEntry(line, objects, measure) {
  const path = linePath(line, objects);
  const width = line.props?.width ?? 0;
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
    ends: lineEnds(line, objects),
    path,
    width,
    ...labelOf(line, middle, LINE_LABEL_SIZE, measure),
  };
}

function layoutNote(object, measure) {
  const size = object.props?.size || DEFAULT_NOTE_SIZE;
  const lineHeight = size * LINE_HEIGHT_RATIO;
  const textWidth = Math.max(0, object.w - 2 * NOTE_PADDING);
  const lines = wrapText(String(object.props?.text ?? ""), textWidth, (text) => measure(text, size));
  const textHeight = Math.max(0, object.h - 2 * NOTE_PADDING);
  const clipped = lines.length * lineHeight > textHeight || lines.some((line) => line.width > textWidth);

  return { size, lineHeight, textWidth, textHeight, lines, clipped };
}

function wrapText(text, maxWidth, measure) {
  const lines = [];

  if (!text.trim()) {
    return lines;
  }

  for (const paragraph of text.split("\n")) {
    let current = "";

    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = current ? `${current} ${word}` : word;

      if (current && measure(candidate) > maxWidth) {
        lines.push(current);
        current = "";
      }

      current = current ? `${current} ${word}` : word;

      while (measure(current) > maxWidth && current.length > 1) {
        let cut = current.length - 1;
        while (cut > 1 && measure(current.slice(0, cut)) > maxWidth) {
          cut -= 1;
        }
        lines.push(current.slice(0, cut));
        current = current.slice(cut);
      }
    }

    lines.push(current);
  }

  return lines.map((line) => ({ text: line, width: measure(line) }));
}

// Image files loaded once each, by `file`; `get` is undefined until a file has loaded, and for good if it fails.
export function createImageCache(directory, onLoad) {
  const loaded = new Map();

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
export function draw(context, pixelRatio, view, renderList, objects, selection, images, drawing, sizeReadout) {
  const canvas = context.canvas;

  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = BOARD_COLOR;
  context.fillRect(0, 0, canvas.width, canvas.height);

  const scale = pixelRatio * view.zoom;
  context.setTransform(scale, 0, 0, scale, pixelRatio * view.x, pixelRatio * view.y);
  context.lineWidth = 1 / view.zoom;
  context.strokeStyle = OUTLINE_COLOR;

  for (const entry of renderList) {
    drawOutline(context, entry, objects.get(entry.id), images);
  }

  for (const entry of renderList.filter((candidate) => selection.includes(candidate.id))) {
    drawSelectionMark(context, entry, view.zoom);
  }

  const [only] = selection.length === 1 ? renderList.filter((entry) => entry.id === selection[0]) : [];
  const onlyObject = only && objects.get(only.id);
  if (isPolygon(onlyObject)) {
    if (!onlyObject.rot) {
      drawHandles(context, only.outline, view.zoom);
      drawHandles(context, edgeMiddles(only.outline), view.zoom, EDGE_HANDLE_SIZE);
    }
  } else if (only && isResizable(onlyObject)) {
    drawHandles(context, only.corners, view.zoom);
  } else if (only?.kind === "line") {
    drawHandles(context, only.ends, view.zoom);
  }

  if (drawing?.length > 0) {
    drawPolygonInProgress(context, drawing, view.zoom);
  }

  if (sizeReadout) {
    drawLabel(context, { label: sizeReadout });
  }
}

function drawPolygonInProgress(context, vertices, zoom) {
  context.beginPath();
  tracePath(context, vertices);
  context.lineWidth = SELECTION_LINE_WIDTH / zoom;
  context.strokeStyle = SELECTION_COLOR;
  context.stroke();

  drawHandles(context, vertices, zoom);
}

function drawHandles(context, points, zoom, handleSize = HANDLE_SIZE) {
  const size = handleSize / zoom;

  context.fillStyle = FALLBACK_FILL;
  context.strokeStyle = SELECTION_COLOR;
  context.lineWidth = 1 / zoom;

  for (const point of points) {
    context.fillRect(point.x - size / 2, point.y - size / 2, size, size);
    context.strokeRect(point.x - size / 2, point.y - size / 2, size, size);
  }
}

function drawSelectionMark(context, entry, zoom) {
  context.beginPath();
  if (entry.kind === "line") {
    tracePath(context, entry.path);
  } else {
    tracePolygon(context, entry.corners);
  }

  context.lineWidth = SELECTION_LINE_WIDTH / zoom;
  context.strokeStyle = SELECTION_COLOR;
  context.stroke();
}

function drawOutline(context, entry, object, images) {
  if (entry.kind === "line") {
    drawLine(context, entry, object);
    return;
  }

  context.beginPath();
  if (entry.radii) {
    context.ellipse(entry.center.x, entry.center.y, entry.radii.x, entry.radii.y, (entry.rot * Math.PI) / 180, 0, 2 * Math.PI);
  } else {
    tracePolygon(context, entry.outline ?? entry.corners);
  }

  context.fillStyle = object?.props?.color || FALLBACK_FILL;
  context.fill();
  context.stroke();

  if (entry.kind === "image") {
    drawImage(context, entry, object, images.get(object.props?.file));
  }

  if (entry.kind === "note") {
    drawNoteText(context, entry, object);
  }

  if (entry.label) {
    drawLabel(context, entry);
  }
}

function drawImage(context, entry, object, image) {
  if (!image) {
    return;
  }

  context.save();
  context.translate(entry.center.x, entry.center.y);
  context.rotate(((object.rot || 0) * Math.PI) / 180);
  context.drawImage(image, -object.w / 2, -object.h / 2, object.w, object.h);
  context.restore();
}

function tracePath(context, points) {
  const [first, ...rest] = points;

  context.moveTo(first.x, first.y);
  for (const point of rest) {
    context.lineTo(point.x, point.y);
  }
}

function tracePolygon(context, vertices) {
  tracePath(context, vertices);
  context.closePath();
}

function drawLabel(context, entry, size = ROOM_LABEL_SIZE) {
  context.save();
  context.fillStyle = TEXT_COLOR;
  context.font = `${size}px ${NOTE_FONT}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(entry.label.text, entry.label.x, entry.label.y);
  context.restore();
}

function drawLine(context, entry, object) {
  context.save();
  context.beginPath();
  tracePath(context, entry.path);
  context.lineJoin = "round";
  context.lineWidth = entry.width;
  context.strokeStyle = object?.props?.color || OUTLINE_COLOR;
  context.stroke();
  context.restore();

  if (entry.label) {
    drawLabel(context, entry, LINE_LABEL_SIZE);
  }
}

function drawNoteText(context, entry, object) {
  context.save();
  context.translate(entry.center.x, entry.center.y);
  context.rotate((entry.rot * Math.PI) / 180);

  const halfW = object.w / 2;
  const halfH = object.h / 2;

  context.save();
  context.beginPath();
  context.rect(-halfW + NOTE_PADDING, -halfH + NOTE_PADDING, entry.textWidth, entry.textHeight);
  context.clip();

  context.fillStyle = TEXT_COLOR;
  context.font = `${entry.size}px ${NOTE_FONT}`;
  context.textBaseline = "top";
  entry.lines.forEach((line, index) => {
    context.fillText(line.text, -halfW + NOTE_PADDING, -halfH + NOTE_PADDING + index * entry.lineHeight);
  });
  context.restore();

  if (entry.clipped) {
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
