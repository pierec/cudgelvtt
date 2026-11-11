// The view, the render list derived from the model, and drawing.

const FULL_ZOOM = 1;
const BOARD_COLOR = "#f4f1ea";
const OUTLINE_COLOR = "#3a3a3a";
const FALLBACK_FILL = "#ffffff";

export function createView() {
  return { x: 0, y: 0, zoom: FULL_ZOOM };
}

export function worldToScreen(view, x, y) {
  return { x: x * view.zoom + view.x, y: y * view.zoom + view.y };
}

export function screenToWorld(view, x, y) {
  return { x: (x - view.x) / view.zoom, y: (y - view.y) / view.zoom };
}

export function buildRenderList(objects) {
  return [...objects.values()].sort(inDrawOrder).map((object) => renderEntry(object, objects));
}

function inDrawOrder(a, b) {
  if (a.z !== b.z) {
    return a.z - b.z;
  }

  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function renderEntry(object, objects) {
  const anchor = worldAnchor(object, objects);
  const center = { x: anchor.x + object.w / 2, y: anchor.y + object.h / 2 };

  const unrotated = [
    { x: anchor.x, y: anchor.y },
    { x: anchor.x + object.w, y: anchor.y },
    { x: anchor.x + object.w, y: anchor.y + object.h },
    { x: anchor.x, y: anchor.y + object.h },
  ];

  return { id: object.id, kind: object.kind, center, corners: unrotated.map((corner) => rotatedAround(center, corner, object.rot)) };
}

function worldAnchor(object, objects) {
  const room = object.parent ? objects.get(object.parent) : undefined;

  return room ? { x: room.x + object.x, y: room.y + object.y } : { x: object.x, y: object.y };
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

export function draw(context, pixelRatio, view, renderList, objects) {
  const canvas = context.canvas;

  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = BOARD_COLOR;
  context.fillRect(0, 0, canvas.width, canvas.height);

  const scale = pixelRatio * view.zoom;
  context.setTransform(scale, 0, 0, scale, pixelRatio * view.x, pixelRatio * view.y);
  context.lineWidth = 1 / view.zoom;
  context.strokeStyle = OUTLINE_COLOR;

  for (const entry of renderList) {
    drawOutline(context, entry, objects.get(entry.id));
  }
}

function drawOutline(context, entry, object) {
  const [first, ...rest] = entry.corners;

  context.beginPath();
  context.moveTo(first.x, first.y);
  for (const corner of rest) {
    context.lineTo(corner.x, corner.y);
  }
  context.closePath();

  context.fillStyle = object?.props?.color || FALLBACK_FILL;
  context.fill();
  context.stroke();
}
