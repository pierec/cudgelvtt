// Committed board state: it changes only by applying events from the server ([SYNC-7]).

const NOTE_DEFAULTS = { w: 100, h: 60, props: { text: "", color: "#ffd966", size: 14 } };

const BOX_PROPS = {
  room: () => ({ shape: "rect", label: "", color: "#d9d2c3" }),
  shape: () => ({ shape: "rect", label: "", color: "#9fc5e8" }),
};

export function createModel() {
  return { clientId: "", seq: 0, meta: { name: "", grid_period: 0 }, objects: new Map(), peers: [] };
}

export function applySnapshot(model, snapshot) {
  model.clientId = snapshot.client_id;
  model.seq = snapshot.seq;
  model.meta = { ...snapshot.meta };
  model.objects = new Map(snapshot.objects.map((object) => [object.id, object]));
  model.peers = [...snapshot.peers];
}

export function applyPresence(model, presence) {
  const peer = { client_id: presence.client_id, name: presence.name };
  const others = model.peers.filter((known) => known.client_id !== presence.client_id);

  switch (presence.status) {
    case "join":
      model.peers = [...others, peer];
      break;
    case "rename":
      model.peers = model.peers.map((known) => (known.client_id === presence.client_id ? peer : known));
      break;
    case "leave":
      model.peers = others;
      break;
  }
}

export function ownName(model) {
  return model.peers.find((peer) => peer.client_id === model.clientId)?.name ?? "";
}

export function applyOpEvent(model, event) {
  const { op, effects } = event;

  switch (op.type) {
    case "add":
      model.objects.set(op.object.id, op.object);
      break;

    case "update":
      patchObject(model, op.id, op.patch);
      break;

    case "delete":
      model.objects.delete(op.id);
      break;

    case "clear":
      model.objects.clear();
      break;

    case "meta":
      model.meta = { ...model.meta, ...op.patch };
      break;
  }

  for (const effect of effects) {
    patchObject(model, effect.id, effect.patch);
  }

  model.seq = event.seq;
}

function patchObject(model, id, patch) {
  const object = model.objects.get(id);
  if (object) {
    model.objects.set(id, { ...object, ...patch });
  }
}

export function newNote(id, x, y) {
  return { id, kind: "note", parent: "", x, y, w: NOTE_DEFAULTS.w, h: NOTE_DEFAULTS.h, rot: 0, props: { ...NOTE_DEFAULTS.props } };
}

const IMAGE_LONGER_SIDE = 400;

// A dropped image keeps its aspect ratio and never exceeds the default longer side ([OBJ-10b]).
export function newImage(id, x, y, uploaded) {
  const scale = Math.min(1, IMAGE_LONGER_SIDE / Math.max(uploaded.natural_w, uploaded.natural_h));
  const props = { file: uploaded.file, natural_w: uploaded.natural_w, natural_h: uploaded.natural_h };

  return { id, kind: "image", parent: "", x, y, w: uploaded.natural_w * scale, h: uploaded.natural_h * scale, rot: 0, props };
}

export function newBox(kind, id, from, to) {
  return {
    id,
    kind,
    parent: "",
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    w: Math.abs(to.x - from.x),
    h: Math.abs(to.y - from.y),
    rot: 0,
    props: BOX_PROPS[kind](),
  };
}

const FEATURE_DEFAULTS = { period: 10, props: { label: "", color: "#c9a66b" } };

// A feature is one grid period square centered on `center` ([UI-26]); the default period stands in when the chamber has none.
export function newFeature(id, center, period) {
  const side = period > 0 ? period : FEATURE_DEFAULTS.period;

  return { id, kind: "feature", parent: "", x: center.x - side / 2, y: center.y - side / 2, w: side, h: side, rot: 0, props: { ...FEATURE_DEFAULTS.props } };
}

const RESIZABLE_KINDS = ["note", "image", "room", "shape"];

// Corners in render-list order: top-left, top-right, bottom-right, bottom-left.
const CORNER_SIGNS = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }];

export function isResizable(object) {
  return RESIZABLE_KINDS.includes(object.kind);
}

// The grid intersection nearest a world point ([UI-8b]); the point itself without a grid (`period` 0).
// On a whole-numbered period the result is an exact multiple of it.
export function gridPoint(point, period) {
  if (!(period > 0)) {
    return point;
  }

  return { x: Math.round(point.x / period) * period, y: Math.round(point.y / period) * period };
}

// Cosine and sine of an object's rotation, exact on quarter turns so an upright drag stays on one axis.
function turnOf(rot) {
  const quarters = (rot || 0) / 90;

  if (Number.isInteger(quarters)) {
    return [{ cos: 1, sin: 0 }, { cos: 0, sin: 1 }, { cos: -1, sin: 0 }, { cos: 0, sin: -1 }][((quarters % 4) + 4) % 4];
  }

  const turn = (rot * Math.PI) / 180;

  return { cos: Math.cos(turn), sin: Math.sin(turn) };
}

// The geometry of an object after one corner is dragged by `drag` while the opposite corner stays where it is.
// Works in the object's own rotated frame, so a rotated object keeps its angle and resizes along its edges.
// Every value is the object's own plus what the drag adds, so a drag of nothing along an axis leaves the values
// on that axis exactly as they were ([SYNC-8b]).
// A side stops at `smallest.w` or `smallest.h`; the spec asks only for a positive size ([OPS-10n]).
export function resizePatch(object, corner, drag, smallest) {
  const { cos, sin } = turnOf(object.rot);
  const sign = CORNER_SIGNS[corner];

  const grownW = Math.max(smallest.w - object.w, sign.x * (drag.x * cos + drag.y * sin));
  const grownH = Math.max(smallest.h - object.h, sign.y * (-drag.x * sin + drag.y * cos));

  const along = { x: (sign.x * grownW) / 2, y: (sign.y * grownH) / 2 };
  const centerShift = { x: along.x * cos - along.y * sin, y: along.x * sin + along.y * cos };

  return {
    x: object.x + (centerShift.x - grownW / 2),
    y: object.y + (centerShift.y - grownH / 2),
    w: object.w + grownW,
    h: object.h + grownH,
  };
}

// The grid line nearest `edge` along one axis of an upright resize, short of `limit`: not below it when the edge
// is on the side that grows with the pointer (`sign` 1), not above it otherwise.
function gridEdge(edge, limit, sign, period) {
  const nearest = Math.round(edge / period) * period;

  if (sign > 0) {
    return nearest >= limit ? nearest : Math.ceil(limit / period) * period;
  }

  return nearest <= limit ? nearest : Math.floor(limit / period) * period;
}

// How much each side of an object grows when its `corner` is dragged by `drag`, in its own rotated frame.
function growth(object, corner, drag) {
  const { cos, sin } = turnOf(object.rot);
  const sign = CORNER_SIGNS[corner];

  return { w: sign.x * (drag.x * cos + drag.y * sin), h: sign.y * (-drag.x * sin + drag.y * cos) };
}

// The world displacement that grows the sides of an object by `grown`, the inverse of [growth].
function dragFor(object, corner, grown) {
  const { cos, sin } = turnOf(object.rot);
  const sign = CORNER_SIGNS[corner];
  const along = { x: sign.x * grown.w, y: sign.y * grown.h };

  return { x: along.x * cos - along.y * sin, y: along.x * sin + along.y * cos };
}

// The grid intersection nearest `to` where the dragged `corner`, at `at`, leaves each side at least `smallest`;
// null if there is none. Those places form a quadrant of the object's own rotated frame, and the nearest point of
// it is `to` with each side's growth held to its minimum. An intersection lies within two periods of that point,
// so only grid rows that close to `to` can hold the answer; on each row the quadrant is one interval of x.
function nearestFittingIntersection(object, corner, at, to, smallest, period) {
  const { cos, sin } = turnOf(object.rot);
  const sign = CORNER_SIGNS[corner];
  const least = { w: smallest.w - object.w, h: smallest.h - object.h };
  const reached = growth(object, corner, { x: to.x - at.x, y: to.y - at.y });
  const held = dragFor(object, corner, { w: Math.max(reached.w, least.w), h: Math.max(reached.h, least.h) });
  const reach = Math.hypot(at.x + held.x - to.x, at.y + held.y - to.y) + 2 * period;

  // Each side's growth is `along.x * (x - at.x) + along.y * (y - at.y)`, and must be at least `least`.
  const sides = [
    { along: { x: sign.x * cos, y: sign.x * sin }, least: least.w },
    { along: { x: -sign.y * sin, y: sign.y * cos }, least: least.h },
  ];

  let best = null;
  let bestDistance = reach;

  for (let row = Math.ceil((to.y - reach) / period); row <= Math.floor((to.y + reach) / period); row++) {
    const y = row * period;
    if (Math.abs(y - to.y) > bestDistance) {
      continue;
    }

    let low = -Infinity;
    let high = Infinity;

    for (const side of sides) {
      const rest = side.least - side.along.y * (y - at.y);

      if (side.along.x > 0) {
        low = Math.max(low, at.x + rest / side.along.x);
      } else if (side.along.x < 0) {
        high = Math.min(high, at.x + rest / side.along.x);
      } else if (rest > 0) {
        low = Infinity;
      }
    }

    let column = Math.round(Math.min(Math.max(to.x, low), high) / period);
    if (column * period < low) {
      column += 1;
    } else if (column * period > high) {
      column -= 1;
    }

    const x = column * period;
    const distance = Math.hypot(x - to.x, y - to.y);

    if (x >= low && x <= high && distance < bestDistance) {
      best = { x, y };
      bestDistance = distance;
    }
  }

  return best;
}

// The geometry of an object after its `corner`, at `at` in the world, is dragged towards `to` and snapped to the
// grid ([UI-8b]); the opposite corner stays where it is. The corner goes to the intersection nearest `to` among
// those that leave each side at least `smallest`, so a grid coarser than the object never collapses it.
// `origin` is the world anchor of the object's parent.
// Upright, the snapped values are assigned rather than added, so a moved edge lies exactly on its grid line
// and the stored coordinate of a child of an on-grid room is an exact multiple too; an edge already on the line
// it snaps to keeps its values, so a drag that snaps back changes nothing ([SYNC-8b]).
// Rotated, quarter turns included, the stored values are not corners, so the corner lands on the intersection up
// to rounding.
export function gridResizePatch(object, corner, at, to, smallest, period, origin) {
  const { cos, sin } = turnOf(object.rot);

  if (cos === 1 && sin === 0) {
    return uprightGridResize(object, corner, to, smallest, period, origin);
  }

  const target = nearestFittingIntersection(object, corner, at, to, smallest, period) ?? to;

  return resizePatch(object, corner, { x: target.x - at.x, y: target.y - at.y }, smallest);
}

function uprightGridResize(object, corner, to, smallest, period, origin) {
  const sign = CORNER_SIGNS[corner];
  const left = origin.x + object.x;
  const top = origin.y + object.y;
  const patch = { x: object.x, y: object.y, w: object.w, h: object.h };

  if (sign.x > 0) {
    const edge = gridEdge(to.x, left + smallest.w, 1, period);
    patch.w = edge === left + object.w ? object.w : edge - origin.x - object.x;
  } else {
    const edge = gridEdge(to.x, left + object.w - smallest.w, -1, period);
    patch.x = edge === left ? object.x : edge - origin.x;
    patch.w = edge === left ? object.w : object.w + (object.x - patch.x);
  }

  if (sign.y > 0) {
    const edge = gridEdge(to.y, top + smallest.h, 1, period);
    patch.h = edge === top + object.h ? object.h : edge - origin.y - object.y;
  } else {
    const edge = gridEdge(to.y, top + object.h - smallest.h, -1, period);
    patch.y = edge === top ? object.y : edge - origin.y;
    patch.h = edge === top ? object.h : object.h + (object.y - patch.y);
  }

  return patch;
}

// Where and how large an object is. `rot` must join once a gesture rotates.
const PLACEMENT = ["parent", "x", "y", "w", "h"];

// The placement fields an op still pending has given an object: those where the object as shown differs
// from `committed`, the model's object. All of them while its add is pending and the model has none.
export function pendingPlacement(object, committed) {
  return PLACEMENT.filter((field) => object[field] !== committed?.[field]);
}

// The object a gesture pressed, restated against the parent it has by now, when another member has
// reparented it or moved that parent since: the same place in the world, in the coordinates a patch must
// use now. `pressAnchor` is where its parent stood at the press. Untouched, it is the object itself.
export function reframed(object, pressAnchor, parent, objects) {
  const anchor = worldAnchor({ parent, x: 0, y: 0 }, objects);
  if (parent === object.parent && anchor.x === pressAnchor.x && anchor.y === pressAnchor.y) {
    return object;
  }

  return { ...object, parent, x: object.x + (pressAnchor.x - anchor.x), y: object.y + (pressAnchor.y - anchor.y) };
}

// The patch for a gesture that brought `object` to `values`; empty when it changed nothing ([SYNC-8b]).
// Gestures add the pointer's displacement to the values they started from, so a value the member left alone
// is identical to the object's and needs no tolerance.
// The patch carries the fields the gesture changed and no others, so it leaves alone what another member
// changes meanwhile. The exceptions keep it whole:
// - `held`, the placement an op still pending had given the object at the press ([pendingPlacement]), goes
//   with it, so the gesture's outcome holds whether that earlier op lands or is refused;
// - a position is one value, so `x` and `y` travel together, and with a new parent, whose frame they
//   are in ([ROOM-4]).
export function gesturePatch(object, values, held) {
  const changed = Object.keys(values).filter((field) => values[field] !== object[field]);
  if (changed.length === 0) {
    return {};
  }

  const fields = new Set([...changed, ...held]);
  if (["parent", "x", "y"].some((field) => fields.has(field))) {
    fields.add("x").add("y");
  }

  const reached = { ...object, ...values };

  return Object.fromEntries([...fields].map((field) => [field, reached[field]]));
}

export function hasArea(object) {
  return object.w > 0 && object.h > 0;
}

// Draw order among siblings: ascending `z`, equal `z` by ascending `id` ([OBJ-4c]); the greater is on top.
export function byZThenId(a, b) {
  if (a.z !== b.z) {
    return a.z - b.z;
  }

  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// Every object in draw order: roots by [byZThenId], each followed by its children in the same order.
export function drawOrder(objects) {
  const all = [...objects.values()];
  const roots = all.filter((object) => !objects.has(object.parent)).sort(byZThenId);
  const ordered = [];

  for (const root of roots) {
    ordered.push(root, ...all.filter((object) => object.parent === root.id).sort(byZThenId));
  }

  return ordered;
}

export function worldAnchor(object, objects) {
  const room = object.parent ? objects.get(object.parent) : undefined;

  return room ? { x: room.x + object.x, y: room.y + object.y } : { x: object.x, y: object.y };
}

// A preview is what a gesture would do to the board, kept apart from it ([SYNC-7b]): objects it
// would add, and patches to objects the model holds.
export function createPreview() {
  return { adds: new Map(), patches: new Map(), awaiting: new Set() };
}

// The objects to show: the model's, overlaid with the previews. The model itself is not touched.
export function previewedObjects(objects, previews) {
  if (previews.length === 0) {
    return objects;
  }

  const shown = new Map(objects);
  let top = Math.max(0, ...[...objects.values()].map((object) => object.z ?? 0));

  for (const preview of previews) {
    for (const [id, patch] of preview.patches) {
      if (shown.has(id)) {
        shown.set(id, { ...shown.get(id), ...patch });
      }
    }

    for (const [id, object] of preview.adds) {
      if (!shown.has(id)) {
        top += 1;
        shown.set(id, { z: top, ...object });
      }
    }
  }

  return shown;
}

const EPSILON = 1e-9;
const CHILD_KINDS = ["note", "shape", "image", "feature"];

// The outline of a `shape` within a w x h box, clockwise from the first vertex ([ROOM-10b]); a `poly` takes its
// `points` as fractions of the box ([ROOM-10f]). Null for an ellipse.
export function outlinePolygon(shape, w, h, points = []) {
  switch (shape) {
    case "poly":
      return points.map((point) => ({ x: point.x * w, y: point.y * h }));

    case "triangle":
      return [{ x: w / 2, y: 0 }, { x: w, y: h }, { x: 0, y: h }];

    case "hex":
      return [{ x: w / 4, y: 0 }, { x: (3 * w) / 4, y: 0 }, { x: w, y: h / 2 }, { x: (3 * w) / 4, y: h }, { x: w / 4, y: h }, { x: 0, y: h / 2 }];

    case "ellipse":
      return null;

    default:
      return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  }
}

function onSegment(point, a, b) {
  const cross = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
  const scale = Math.hypot(b.x - a.x, b.y - a.y) || 1;

  return (
    Math.abs(cross) <= EPSILON * scale &&
    point.x >= Math.min(a.x, b.x) - EPSILON &&
    point.x <= Math.max(a.x, b.x) + EPSILON &&
    point.y >= Math.min(a.y, b.y) - EPSILON &&
    point.y <= Math.max(a.y, b.y) + EPSILON
  );
}

function insidePolygon(point, polygon) {
  let inside = false;

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];

    if (onSegment(point, a, b)) {
      return true;
    }

    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }

  return inside;
}

// Whether a world point lies within a room's outline, its boundary included ([ROOM-2]).
export function roomContains(room, point, objects) {
  return outlineContains(worldOutline(room, objects), point);
}

// The room an object dropped with its anchor at `anchor` belongs to: the smallest room containing its
// center, the topmost on a tie ([ROOM-3b], [ROOM-3c]). Rooms and lines take no parent.
export function dropParent(object, anchor, objects) {
  if (!CHILD_KINDS.includes(object.kind)) {
    return null;
  }

  const center = { x: anchor.x + object.w / 2, y: anchor.y + object.h / 2 };
  let best = null;

  for (const room of objects.values()) {
    if (room.kind !== "room" || room.id === object.id || !roomContains(room, center, objects)) {
      continue;
    }

    const smaller = best === null || room.w * room.h < best.w * best.h;
    const tied = best !== null && room.w * room.h === best.w * best.h && byZThenId(room, best) > 0;

    if (smaller || tied) {
      best = room;
    }
  }

  return best;
}

// The coordinates of an object, under the parent it has, once its anchor is at `anchor` in the world:
// its own, shifted by as much as the anchor is.
// With a grid the anchor goes to the nearest intersection ([UI-8b]), and the coordinates are that intersection
// against the parent's anchor, so they are exact multiples of the period while the parent is on the grid. An
// anchor that snaps back to where it was keeps the object's own values ([SYNC-8b]).
export function positionAt(object, anchor, objects, grid = 0) {
  const from = worldAnchor(object, objects);

  if (grid > 0) {
    const snapped = gridPoint(anchor, grid);
    const origin = worldAnchor({ parent: object.parent, x: 0, y: 0 }, objects);

    return {
      x: snapped.x === from.x ? object.x : snapped.x - origin.x,
      y: snapped.y === from.y ? object.y : snapped.y - origin.y,
    };
  }

  return { x: object.x + (anchor.x - from.x), y: object.y + (anchor.y - from.y) };
}

const WALL_REACH = 0.4;

// The patch placing an object whose anchor is `anchor` in the world, snapped to `grid` if there is one: its
// position under the parent it has, or under another drop-parent, against that parent's anchor and carrying
// it ([ROOM-4]). The drop-parent is the one for where the object lands.
// A feature snapped to a room's wall belongs to that room ([UI-26g]); `wallRoom` names the room an earlier snap chose.
export function dropPatch(object, anchor, objects, grid = 0, wallRoom = null) {
  const { target, period, room } = snappedAnchor(object, anchor, objects, grid);
  const landed = gridPoint(target, period);
  const parent = wallRoom ?? room ?? dropParent(object, landed, objects);
  const parentId = parent ? parent.id : "";

  if (parentId === (object.parent ?? "")) {
    return positionAt(object, target, objects, period);
  }

  const origin = parent ? worldAnchor(parent, objects) : { x: 0, y: 0 };

  return { parent: parentId, x: landed.x - origin.x, y: landed.y - origin.y };
}

// The anchor an object lands at and the grid period still to apply to it: a feature within reach of a room's wall
// lands centered on it, with no further snapping ([UI-26c]); anything else snaps to `grid`.
function snappedAnchor(object, anchor, objects, grid) {
  if (object.kind === "feature") {
    const half = { x: object.w / 2, y: object.h / 2 };
    const wall = wallSnap({ x: anchor.x + half.x, y: anchor.y + half.y }, objects, grid);

    if (wall) {
      return { target: { x: wall.point.x - half.x, y: wall.point.y - half.y }, period: 0, room: wall.room };
    }
  }

  return { target: anchor, period: grid, room: null };
}

// The position previewing a drag of `object` to `anchor`, under the parent it has: where a drop lands it, wall included ([UI-26f]).
export function dragPosition(object, anchor, objects, grid = 0) {
  const { target, period } = snappedAnchor(object, anchor, objects, grid);

  return positionAt(object, target, objects, period);
}

// Where a feature whose unsnapped center is `center` is centered when it snaps to a room's wall ([UI-26c], [UI-26d]), as
// `{point, room}` with the room whose outline it snapped to ([UI-26g]), or null when snapping is off or no room's drawn outline is
// within WALL_REACH of a grid period. The nearest outline wins, then the one containing `center`, then the topmost room; the point
// is the outline's nearest to the grid intersection nearest `center`.
export function wallSnap(center, objects, grid) {
  if (!(grid > 0)) {
    return null;
  }

  let best = null;

  for (const room of objects.values()) {
    if (room.kind !== "room") {
      continue;
    }

    const outline = worldOutline(room, objects);
    const distance = outlineDistance(outline, center);
    if (distance > WALL_REACH * grid + EPSILON) {
      continue;
    }

    const candidate = { room, outline, distance, inside: outlineContains(outline, center) };
    if (best === null || wallPrecedes(candidate, best)) {
      best = candidate;
    }
  }

  return best && { point: outlineNearest(best.outline, gridPoint(center, grid)), room: best.room };
}

function wallPrecedes(candidate, best) {
  if (Math.abs(candidate.distance - best.distance) > EPSILON) {
    return candidate.distance < best.distance;
  }

  if (candidate.inside !== best.inside) {
    return candidate.inside;
  }

  return byZThenId(candidate.room, best.room) > 0;
}

// Where an object's box is centered in the world; a line end Attached to it resolves there ([UI-17]).
export function objectCenter(object, objects) {
  const anchor = worldAnchor(object, objects);

  return { x: anchor.x + object.w / 2, y: anchor.y + object.h / 2 };
}

export function rotatedAround(center, point, degrees) {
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

// An object's drawn outline in the world, turned with it: `polygon` vertices for rooms and shapes by their `shape`
// ([ROOM-10b], [ROOM-10f]) and for every other kind by its box, or `radii` and `rot` around `center` for an ellipse.
export function worldOutline(object, objects) {
  const anchor = worldAnchor(object, objects);
  const center = objectCenter(object, objects);
  const rot = object.rot || 0;
  const outlined = object.kind === "room" || object.kind === "shape";
  const polygon = outlined ? outlinePolygon(object.props?.shape, object.w, object.h, object.props?.points) : outlinePolygon("rect", object.w, object.h);

  if (!polygon) {
    return { center, rot, radii: { x: object.w / 2, y: object.h / 2 } };
  }

  return { center, rot, polygon: polygon.map((vertex) => rotatedAround(center, { x: anchor.x + vertex.x, y: anchor.y + vertex.y }, rot)) };
}

export const MIN_POLYGON_POINTS = 3;
export const MAX_POLYGON_POINTS = 64;

export function isPolygon(object) {
  return (object?.kind === "room" || object?.kind === "shape") && object.props?.shape === "poly";
}

// A `poly` room's or shape's vertices in the world, in drawing order, as they stand before any turn ([OBJ-16]).
export function polygonVertices(object, objects) {
  const anchor = worldAnchor(object, objects);

  return outlinePolygon("poly", object.w, object.h, object.props?.points).map((vertex) => ({ x: anchor.x + vertex.x, y: anchor.y + vertex.y }));
}

// The middle of each edge of a closed polygon, the edge from each vertex to the next.
export function edgeMiddles(vertices) {
  return vertices.map((vertex, index) => {
    const next = vertices[(index + 1) % vertices.length];

    return { x: (vertex.x + next.x) / 2, y: (vertex.y + next.y) / 2 };
  });
}

// The box that fits world `vertices`, positioned against `origin`, its parent's anchor, with the vertices as
// fractions of it ([OBJ-16]); null when they enclose no area.
export function fittedPolygon(vertices, origin = { x: 0, y: 0 }) {
  const xs = vertices.map((vertex) => vertex.x);
  const ys = vertices.map((vertex) => vertex.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const w = Math.max(...xs) - left;
  const h = Math.max(...ys) - top;

  if (!(w > 0 && h > 0)) {
    return null;
  }

  return { x: left - origin.x, y: top - origin.y, w, h, points: vertices.map((vertex) => ({ x: (vertex.x - left) / w, y: (vertex.y - top) / h })) };
}

// The `poly` room or shape whose box fits world `vertices` ([UI-27b]); null for fewer than three or no area.
export function newPolygon(kind, id, vertices) {
  const fitted = vertices.length >= MIN_POLYGON_POINTS ? fittedPolygon(vertices) : null;
  if (!fitted) {
    return null;
  }

  const { points, ...box } = fitted;

  return { id, kind, parent: "", ...box, rot: 0, props: { ...BOX_PROPS[kind](), shape: "poly", points } };
}

// The values of a `poly` room or shape whose vertices become world `vertices`: the box refitted to them and the
// points re-expressed against it ([UI-28]); null when they enclose no area.
export function reshapedPolygon(object, vertices, objects) {
  const fitted = fittedPolygon(vertices, worldAnchor({ parent: object.parent, x: 0, y: 0 }, objects));
  if (!fitted) {
    return null;
  }

  const { points, ...box } = fitted;

  return { ...box, props: { ...object.props, points } };
}

// Props after `change`; a shape other than `poly` carries no points ([UI-2c]).
export function changedProps(props, change) {
  const changed = { ...props, ...change };

  if ("shape" in changed && changed.shape !== "poly") {
    delete changed.points;
  }

  return changed;
}

const STYLE_FIELDS = { room: ["color", "shape"], shape: ["color", "shape"], note: ["color", "size"], line: ["color", "width", "route"], feature: ["color"] };

// The style an object passes on ([UI-23b]): its kind's style fields that it has set, `poly` never among them.
export function styleOf(object) {
  const style = {};

  for (const field of STYLE_FIELDS[object.kind] ?? []) {
    if (object.props?.[field] !== undefined && !(field === "shape" && object.props.shape === "poly")) {
      style[field] = object.props[field];
    }
  }

  return style;
}

// The props change that applies `style` to `object`: only the fields its kind has, and only those that differ.
// Empty when it shares none or would change nothing.
export function styleChange(object, style) {
  const change = {};

  for (const field of STYLE_FIELDS[object.kind] ?? []) {
    if (field in style && object.props?.[field] !== style[field]) {
      change[field] = style[field];
    }
  }

  return change;
}

// A world point in an ellipse outline's own frame, scaled so that its boundary is the unit circle.
function onUnitCircle(outline, point) {
  const local = rotatedAround(outline.center, point, -outline.rot);

  return { x: (local.x - outline.center.x) / outline.radii.x, y: (local.y - outline.center.y) / outline.radii.y };
}

// Whether a world point lies within a drawn outline, its boundary included.
export function outlineContains(outline, point) {
  if (outline.polygon) {
    return insidePolygon(point, outline.polygon);
  }

  const unit = onUnitCircle(outline, point);

  return unit.x * unit.x + unit.y * unit.y <= 1 + EPSILON;
}

// The center of area of a polygon, or null when it has none.
function polygonCentroid(polygon) {
  let area = 0;
  let x = 0;
  let y = 0;

  polygon.forEach((a, index) => {
    const b = polygon[(index + 1) % polygon.length];
    const cross = a.x * b.y - b.x * a.y;

    area += cross;
    x += (a.x + b.x) * cross;
    y += (a.y + b.y) * cross;
  });

  return area === 0 ? null : { x: x / (3 * area), y: y / (3 * area) };
}

// Where an outline's label sits by default: its centroid, or the box center when that lies outside it ([UI-15b]).
export function labelAnchor(outline, center) {
  const centroid = outline.polygon ? polygonCentroid(outline.polygon) : null;

  return centroid && outlineContains(outline, centroid) ? centroid : center;
}

// A label's position moved by its `label_at` offset ([UI-31c]).
export function offsetLabel(props, at) {
  const offset = props?.label_at;

  return offset ? { x: at.x + offset.dx, y: at.y + offset.dy } : at;
}

// Whether a world point lies on a drawn label `{x, y, width, size}`, centered on its position.
export function labelContains(label, point) {
  return Math.abs(point.x - label.x) <= label.width / 2 && Math.abs(point.y - label.y) <= label.size / 2;
}

const ELLIPSE_SAMPLES = 64;

// The point of an ellipse's boundary nearest a world point: the nearest of evenly spaced boundary points,
// refined between its neighbours.
function ellipseNearest(outline, point) {
  const local = rotatedAround(outline.center, point, -outline.rot);
  const { x: rx, y: ry } = outline.radii;
  const at = (theta) => ({ x: outline.center.x + rx * Math.cos(theta), y: outline.center.y + ry * Math.sin(theta) });
  const apart = (theta) => Math.hypot(at(theta).x - local.x, at(theta).y - local.y);

  const step = (2 * Math.PI) / ELLIPSE_SAMPLES;
  let best = 0;
  for (let index = 1; index < ELLIPSE_SAMPLES; index++) {
    if (apart(index * step) < apart(best)) {
      best = index * step;
    }
  }

  let low = best - step;
  let high = best + step;
  while (high - low > 1e-12) {
    const left = low + (high - low) / 3;
    const right = high - (high - low) / 3;
    if (apart(left) < apart(right)) {
      high = right;
    } else {
      low = left;
    }
  }

  return rotatedAround(outline.center, at((low + high) / 2), outline.rot);
}

function segmentNearest(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length));

  return { x: a.x + t * dx, y: a.y + t * dy };
}

function polygonNearest(polygon, point) {
  const nearests = polygon.map((vertex, index) => segmentNearest(point, vertex, polygon[(index + 1) % polygon.length]));

  return nearests.reduce((best, candidate) => (Math.hypot(candidate.x - point.x, candidate.y - point.y) < Math.hypot(best.x - point.x, best.y - point.y) ? candidate : best));
}

// The point of a drawn outline nearest a world point, inside or out.
export function outlineNearest(outline, point) {
  return outline.polygon ? polygonNearest(outline.polygon, point) : ellipseNearest(outline, point);
}

// The distance between a world point, inside or out, and a drawn outline.
export function outlineDistance(outline, point) {
  const nearest = outlineNearest(outline, point);

  return Math.hypot(nearest.x - point.x, nearest.y - point.y);
}

// Where the segment from `a` to `b` crosses a drawn outline, as fractions of the way from `a`, in ascending order.
export function outlineCrossings(outline, a, b) {
  return (outline.polygon ? polygonCrossings(outline.polygon, a, b) : ellipseCrossings(outline, a, b)).sort((first, second) => first - second);
}

function polygonCrossings(polygon, a, b) {
  const crossings = [];
  const ray = { x: b.x - a.x, y: b.y - a.y };

  polygon.forEach((p, index) => {
    const q = polygon[(index + 1) % polygon.length];
    const edge = { x: q.x - p.x, y: q.y - p.y };
    const denominator = ray.x * edge.y - ray.y * edge.x;
    if (Math.abs(denominator) <= EPSILON) {
      return;
    }

    const t = ((p.x - a.x) * edge.y - (p.y - a.y) * edge.x) / denominator;
    const u = ((p.x - a.x) * ray.y - (p.y - a.y) * ray.x) / denominator;

    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
      crossings.push(t);
    }
  });

  return crossings;
}

function ellipseCrossings(outline, a, b) {
  const from = onUnitCircle(outline, a);
  const to = onUnitCircle(outline, b);
  const d = { x: to.x - from.x, y: to.y - from.y };
  const quadratic = d.x * d.x + d.y * d.y;
  const linear = 2 * (from.x * d.x + from.y * d.y);
  const constant = from.x * from.x + from.y * from.y - 1;
  const discriminant = linear * linear - 4 * quadratic * constant;

  if (quadratic === 0 || discriminant < 0) {
    return [];
  }

  const root = Math.sqrt(discriminant);

  return [(-linear - root) / (2 * quadratic), (-linear + root) / (2 * quadratic)].filter((t) => t >= 0 && t <= 1);
}

// The world points a line's ends resolve to: a Free end against the line's anchor, an Attached end at its object's
// center wherever that object is now ([LINE-3b], [UI-17]). An end whose object is gone stays at the anchor until
// the delete's effects free it ([LINE-4b]).
export function lineEnds(line, objects) {
  return (line.props?.points ?? []).map((end) => {
    if (!("object" in end)) {
      return { x: line.x + end.dx, y: line.y + end.dy };
    }

    const object = objects.get(end.object);

    return object ? objectCenter(object, objects) : { x: line.x, y: line.y };
  });
}

// The path between two resolved ends: one segment for a `straight` line ([UI-17d]); for an `elbow`, runs leaving
// each end along the axis on which the ends lie farther apart, horizontally on a tie ([UI-17b]), joined halfway as
// a Z, or one segment between level ends ([UI-17c]).
function routeBetween(route, from, to) {
  if (route !== "elbow" || from.x === to.x || from.y === to.y) {
    return [from, to];
  }

  if (Math.abs(to.x - from.x) >= Math.abs(to.y - from.y)) {
    const middle = (from.x + to.x) / 2;
    return [from, { x: middle, y: from.y }, { x: middle, y: to.y }, to];
  }

  const middle = (from.y + to.y) / 2;

  return [from, { x: from.x, y: middle }, { x: to.x, y: middle }, to];
}

function lengthsAlong(path) {
  const lengths = [0];

  for (let index = 1; index < path.length; index++) {
    lengths.push(lengths[index - 1] + Math.hypot(path[index].x - path[index - 1].x, path[index].y - path[index - 1].y));
  }

  return lengths;
}

// The point a distance along a path.
export function pointAlong(path, distance) {
  const lengths = lengthsAlong(path);

  for (let index = 1; index < path.length; index++) {
    if (distance <= lengths[index] || index === path.length - 1) {
      const span = lengths[index] - lengths[index - 1];
      const t = span === 0 ? 0 : Math.min(1, Math.max(0, (distance - lengths[index - 1]) / span));
      const a = path[index - 1];
      const b = path[index];

      return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
    }
  }

  return path[0];
}

export function pathLength(path) {
  return lengthsAlong(path).at(-1);
}

// The distances along a path at which it crosses a drawn outline, in ascending order.
function crossingsAlong(path, outline) {
  const lengths = lengthsAlong(path);
  const crossings = [];

  for (let index = 1; index < path.length; index++) {
    const span = lengths[index] - lengths[index - 1];

    for (const t of outlineCrossings(outline, path[index - 1], path[index])) {
      crossings.push(lengths[index - 1] + t * span);
    }
  }

  return crossings;
}

// The part of a path between two distances along it.
function subPath(path, from, to) {
  const lengths = lengthsAlong(path);
  const inner = path.filter((_, index) => lengths[index] > from && lengths[index] < to);

  return [pointAlong(path, from), ...inner, pointAlong(path, to)];
}

// How far along a path, walking forward (`direction` 1) or back from its far end (-1), it first goes from inside a
// drawn outline to outside it; undefined if it never does.
function firstExit(path, outline, direction) {
  const step = 1e-6 * Math.max(1, pathLength(path));
  const crossings = crossingsAlong(path, outline);
  const walked = direction > 0 ? crossings : crossings.reverse();
  const inside = (distance) => outlineContains(outline, pointAlong(path, distance));

  return walked.find((distance) => inside(distance - direction * step) && !inside(distance + direction * step));
}

function attachedOutline(end, objects) {
  const object = "object" in end ? objects.get(end.object) : undefined;

  return object && worldOutline(object, objects);
}

// A line's drawn path in the world: its route between its resolved ends, stopping where it first leaves the drawn
// outline of each object an end is attached to ([UI-17e]). Ends whose outlines leave nothing between them are not
// clipped.
export function linePath(line, objects) {
  const ends = lineEnds(line, objects);
  const path = routeBetween(line.props?.route, ends[0], ends[ends.length - 1]);
  const [first, last] = [line.props.points[0], line.props.points[line.props.points.length - 1]];
  const startOutline = attachedOutline(first, objects);
  const endOutline = attachedOutline(last, objects);

  const total = pathLength(path);
  const from = startOutline ? (firstExit(path, startOutline, 1) ?? 0) : 0;
  const to = endOutline ? (firstExit(path, endOutline, -1) ?? total) : total;

  return from < to ? subPath(path, from, to) : path;
}

// Every object but lines, topmost first: roots by `z`, each room's children drawn right above it.
function attachableTopmostFirst(objects) {
  return drawOrder(objects)
    .filter((object) => object.kind !== "line")
    .reverse();
}

// The object a line end released at a world point attaches to ([LINE-5]): the topmost one other than a line whose
// drawn outline contains the point, else the one whose drawn outline is nearest within `reach`, the topmost on a
// tie ([LINE-5b]); null for none.
export function attachmentAt(objects, point, reach) {
  const candidates = attachableTopmostFirst(objects).map((object) => ({ object, outline: worldOutline(object, objects) }));
  const under = candidates.find((candidate) => outlineContains(candidate.outline, point));

  if (under) {
    return under.object;
  }

  let best = null;

  for (const candidate of candidates) {
    const distance = outlineDistance(candidate.outline, point);

    if (distance <= reach && (best === null || distance < best.distance)) {
      best = { object: candidate.object, distance };
    }
  }

  return best?.object ?? null;
}

// The end a line end released with the unsnapped pointer at `pointer` takes: Attached per [attachmentAt], or Free
// against the line's anchor at `dropped`, where the end was carried to, snapped to `grid` ([LINE-5c]).
export function lineEndAt(line, pointer, dropped, objects, reach, grid) {
  const object = attachmentAt(objects, pointer, reach);
  if (object) {
    return { object: object.id };
  }

  const at = gridPoint(dropped, grid);

  return { dx: at.x - line.x, dy: at.y - line.y };
}

export function sameLineEnd(a, b) {
  return a?.object === b?.object && a?.dx === b?.dx && a?.dy === b?.dy;
}

const LINE_PROPS = { width: 4, route: "elbow", color: "#6b5b45", label: "" };

// The `elbow` line drawn by dragging from one world point to another ([UI-16]), anchored at the first, snapped;
// null when both ends come to the same.
export function newLine(id, from, to, objects, reach, grid) {
  const anchor = gridPoint(from, grid);
  const line = { id, kind: "line", parent: "", x: anchor.x, y: anchor.y, w: 0, h: 0, rot: 0, props: { ...LINE_PROPS } };
  const ends = [lineEndAt(line, from, from, objects, reach, grid), lineEndAt(line, to, to, objects, reach, grid)];

  return sameLineEnd(ends[0], ends[1]) ? null : { ...line, props: { ...line.props, points: ends } };
}
