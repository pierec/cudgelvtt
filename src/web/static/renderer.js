// The view, the render list derived from the objects to show, and drawing.

import { byZThenId, corridorPoints, doorPoint, isResizable, outlinePolygon, worldAnchor } from "./model.js";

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
const DOOR_COLOR = "#8a5a2b";
const DOOR_RADIUS = 4;
const DOOR_LABEL_SIZE = 12;
const ROOM_LABEL_SIZE = 16;
const CORRIDOR_COLOR = "#d9d2c3";

// How close, in CSS pixels, a press must be to a corner to grab its resize handle.
export const HANDLE_REACH = 8;

// How close, in CSS pixels, a press must be to a door to address it with the door tool.
export const DOOR_REACH = 8;

// How close, in CSS pixels, a click must be to a wall to add a door to it.
export const WALL_REACH = 16;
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

export function entryAt(renderList, point) {
  for (let index = renderList.length - 1; index >= 0; index -= 1) {
    if (insidePolygon(point, renderList[index].corners)) {
      return renderList[index];
    }
  }

  return undefined;
}

// The door of a room's entry nearest a point, within `reach`; undefined for none.
export function doorAt(entry, point, reach) {
  const near = (entry.doors ?? []).map((door) => ({ door, distance: Math.hypot(door.x - point.x, door.y - point.y) }));
  const nearest = near.sort((a, b) => a.distance - b.distance)[0];

  return nearest && nearest.distance <= reach ? nearest.door : undefined;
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

function insidePolygon(point, polygon) {
  let inside = false;

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];

    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }

  return inside;
}

export function buildRenderList(objects, measure, gridPeriod = 0) {
  const entries = inDrawOrder(objects).map((object) => renderEntry(object, objects, measure));

  return withDoorText(entries, gridPeriod);
}

// How many grid periods apart two doors showing the same text may stand and still clash ([UI-21]).
const CLASH_PERIODS = 4;

// Gives each door the `text` it is drawn with: its label or number, qualified by its room label when it clashes ([UI-21b]).
function withDoorText(entries, gridPeriod) {
  const plain = entries.map((entry) => ({ ...entry, doors: entry.doors?.map((door) => ({ ...door, text: door.label ? door.label : String(door.n) })) }));
  const reach = CLASH_PERIODS * gridPeriod;

  const clashes = (door, room) =>
    plain.some((other) => other !== room && other.doors?.some((candidate) => candidate.text === door.text && Math.hypot(candidate.x - door.x, candidate.y - door.y) <= reach));

  for (const entry of plain) {
    for (const door of entry.doors ?? []) {
      door.clash = clashes(door, entry);
    }
  }

  for (const entry of plain) {
    for (const door of entry.doors ?? []) {
      door.text = door.clash && entry.label ? `${entry.label.text}\u00b7${door.text}` : door.text;
      delete door.clash;
    }
  }

  return plain;
}

function inDrawOrder(objects) {
  const all = [...objects.values()];
  const roots = all.filter((object) => !objects.has(object.parent)).sort(byZThenId);
  const ordered = [];

  for (const root of roots) {
    ordered.push(root, ...all.filter((object) => object.parent === root.id).sort(byZThenId));
  }

  return ordered;
}

function renderEntry(object, objects, measure) {
  if (object.kind === "corridor") {
    return corridorEntry(object, objects);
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
    return {
      ...entry,
      ...outlineOf(object, anchor, center),
      doors: (object.props?.doors ?? []).map((door) => ({ ...door, ...doorPoint(object, objects, door) })),
      ...labelOf(object, center),
    };
  }

  if (object.kind === "shape") {
    return { ...entry, ...outlineOf(object, anchor, center), ...labelOf(object, center) };
  }

  return object.kind === "note" ? { ...entry, rot: object.rot || 0, ...layoutNote(object, measure) } : entry;
}

// The drawn label as `{text, x, y}`, centered on the object's box; none for an empty label.
function labelOf(object, center) {
  const text = String(object.props?.label ?? "");

  return text ? { label: { text, x: center.x, y: center.y } } : {};
}

// The world vertices of an object's `shape` outline ([ROOM-10b]) turned with it; an ellipse has none, only radii.
function outlineOf(object, anchor, center) {
  const rot = object.rot || 0;
  const polygon = outlinePolygon(object.props?.shape, object.w, object.h);

  if (!polygon) {
    return { rot, outline: [], radii: { x: object.w / 2, y: object.h / 2 } };
  }

  const outline = polygon.map((vertex) => rotatedAround(center, { x: anchor.x + vertex.x, y: anchor.y + vertex.y }, rot));

  return { rot, outline };
}

// A corridor's `corners` bound its resolved points, widened by half its width, so it can be hit and marked.
function corridorEntry(corridor, objects) {
  const points = corridorPoints(corridor, objects);
  const reach = (corridor.props?.width ?? 0) / 2;
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const left = Math.min(...xs) - reach;
  const right = Math.max(...xs) + reach;
  const top = Math.min(...ys) - reach;
  const bottom = Math.max(...ys) + reach;

  return {
    id: corridor.id,
    kind: corridor.kind,
    center: { x: (left + right) / 2, y: (top + bottom) / 2 },
    corners: [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }],
    width: corridor.props?.width ?? 0,
    points,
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

function rotatedAround(center, point, degrees) {
  if (!degrees) {
    return point;
  }

  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - center.x;
  const dy = point.y - center.y;

  return { x: center.x + dx * cos - dy * sin, y: center.y + dx * sin + dy * cos };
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

export function draw(context, pixelRatio, view, renderList, objects, selection, ghost, images) {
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

  for (const entry of renderList) {
    drawDoors(context, entry, view.zoom);
  }

  if (ghost) {
    drawGhostDoor(context, ghost, view.zoom);
  }

  for (const entry of renderList.filter((candidate) => selection.includes(candidate.id))) {
    drawSelectionMark(context, entry, view.zoom);
  }

  const [only] = selection.length === 1 ? renderList.filter((entry) => entry.id === selection[0]) : [];
  if (only && isResizable(objects.get(only.id))) {
    drawHandles(context, only.corners, view.zoom);
  } else if (only?.kind === "corridor") {
    drawHandles(context, [only.points[0], only.points[only.points.length - 1]], view.zoom);
  }
}

function drawGhostDoor(context, ghost, zoom) {
  context.save();
  context.globalAlpha = 0.5;
  context.fillStyle = DOOR_COLOR;
  context.beginPath();
  context.arc(ghost.x, ghost.y, DOOR_RADIUS / zoom, 0, 2 * Math.PI);
  context.fill();
  context.restore();
}

function drawDoors(context, entry, zoom) {
  const radius = DOOR_RADIUS / zoom;

  context.save();
  context.font = `${DOOR_LABEL_SIZE / zoom}px ${NOTE_FONT}`;
  context.textBaseline = "middle";

  for (const door of entry.doors ?? []) {
    context.fillStyle = DOOR_COLOR;
    context.beginPath();
    context.arc(door.x, door.y, radius, 0, 2 * Math.PI);
    context.fill();
    context.stroke();

    context.fillStyle = TEXT_COLOR;
    context.fillText(door.text, door.x + 2 * radius, door.y);
  }

  context.restore();
}

function drawHandles(context, points, zoom) {
  const size = HANDLE_SIZE / zoom;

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
  tracePolygon(context, entry.corners);

  context.lineWidth = SELECTION_LINE_WIDTH / zoom;
  context.strokeStyle = SELECTION_COLOR;
  context.stroke();
}

function drawOutline(context, entry, object, images) {
  if (entry.kind === "corridor") {
    drawCorridor(context, entry);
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
    drawRoomLabel(context, entry);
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

function tracePolygon(context, vertices) {
  const [first, ...rest] = vertices;

  context.moveTo(first.x, first.y);
  for (const vertex of rest) {
    context.lineTo(vertex.x, vertex.y);
  }
  context.closePath();
}

function drawRoomLabel(context, entry) {
  context.save();
  context.fillStyle = TEXT_COLOR;
  context.font = `${ROOM_LABEL_SIZE}px ${NOTE_FONT}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(entry.label.text, entry.label.x, entry.label.y);
  context.restore();
}

function drawCorridor(context, entry) {
  const [first, ...rest] = entry.points;
  const outline = context.lineWidth;

  context.save();
  context.beginPath();
  context.moveTo(first.x, first.y);
  for (const point of rest) {
    context.lineTo(point.x, point.y);
  }

  context.lineJoin = "round";
  context.lineWidth = entry.width + 2 * outline;
  context.stroke();
  context.lineWidth = entry.width;
  context.strokeStyle = CORRIDOR_COLOR;
  context.stroke();
  context.restore();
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
