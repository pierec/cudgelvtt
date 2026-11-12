// Committed board state: it changes only by applying events from the server ([SYNC-7]).

const NOTE_DEFAULTS = { w: 100, h: 60, props: { text: "", color: "#ffd966", size: 14 } };

const CORRIDOR_WIDTH = 10;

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
const CHILD_KINDS = ["note", "shape", "image"];

// A room's outline within its w x h box, clockwise from the first vertex ([ROOM-10b]); null for an ellipse.
export function outlinePolygon(shape, w, h) {
  switch (shape) {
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
  const anchor = worldAnchor(room, objects);
  const local = { x: point.x - anchor.x, y: point.y - anchor.y };
  const polygon = outlinePolygon(room.props?.shape, room.w, room.h);

  if (polygon) {
    return insidePolygon(local, polygon);
  }

  const dx = (local.x - room.w / 2) / (room.w / 2);
  const dy = (local.y - room.h / 2) / (room.h / 2);

  return dx * dx + dy * dy <= 1 + EPSILON;
}

// The room an object dropped with its anchor at `anchor` belongs to: the smallest room containing its
// center, the topmost on a tie ([ROOM-3b], [ROOM-3c]). Rooms and corridors take no parent.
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

// The patch placing an object whose anchor is `anchor` in the world, snapped to `grid` if there is one: its
// position under the parent it has, or under another drop-parent, against that parent's anchor and carrying
// it ([ROOM-4]). The drop-parent is the one for where the object lands.
export function dropPatch(object, anchor, objects, grid = 0) {
  const landed = gridPoint(anchor, grid);
  const parent = dropParent(object, landed, objects);
  const parentId = parent ? parent.id : "";

  if (parentId === (object.parent ?? "")) {
    return positionAt(object, anchor, objects, grid);
  }

  const origin = parent ? worldAnchor(parent, objects) : { x: 0, y: 0 };

  return { parent: parentId, x: landed.x - origin.x, y: landed.y - origin.y };
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

// The outline vertices, by index into [outlinePolygon], that open and close the wall each side addresses,
// clockwise ([ROOM-10], [ROOM-10b]).
const WALL_ENDS = {
  rect: { N: [0, 1], NE: [1, 2], E: [1, 2], SE: [2, 3], S: [2, 3], SW: [3, 0], W: [3, 0], NW: [0, 1] },
  triangle: { N: [0, 1], NE: [0, 1], E: [0, 1], SE: [1, 2], S: [1, 2], SW: [1, 2], W: [2, 0], NW: [2, 0] },
  hex: { N: [0, 1], NE: [1, 2], E: [2, 3], SE: [2, 3], S: [3, 4], SW: [4, 5], W: [5, 0], NW: [5, 0] },
};

// The point a side and `t` address on a room's outline, relative to the room's anchor ([ROOM-10c]).
// On an ellipse `t` is the clockwise angle fraction from N and the side plays no part ([ROOM-10d]).
export function wallPoint(shape, w, h, side, t) {
  const polygon = outlinePolygon(shape, w, h);

  if (!polygon) {
    return ellipsePoint(w, h, t);
  }

  const [from, to] = (WALL_ENDS[shape] ?? WALL_ENDS.rect)[side];
  const a = polygon[from];
  const b = polygon[to];

  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
}

function ellipsePoint(w, h, t) {
  const theta = 2 * Math.PI * t;

  return { x: w / 2 + (w / 2) * Math.sin(theta), y: h / 2 - (h / 2) * Math.cos(theta) };
}

// A corridor's points in the world: Free points against its anchor, Attached points on the addressed room's
// current wall ([CORR-2]) or at its door's current wall point ([CORR-7b]). An Attached point whose room or door
// is gone stays at the anchor until the delete's or update's effects convert it ([CORR-4b], [CORR-8b]).
export function corridorPoints(corridor, objects) {
  return (corridor.props?.points ?? []).map((point) => {
    if (!("room" in point)) {
      return { x: corridor.x + point.dx, y: corridor.y + point.dy };
    }

    const room = objects.get(point.room);
    const wall = "door" in point ? room?.props?.doors?.find((door) => door.n === point.door) : point;
    if (!room || !wall) {
      return { x: corridor.x, y: corridor.y };
    }

    return doorPoint(room, objects, wall);
  });
}

// Where a door, or any side and `t`, stands in the world: its wall point against the room's anchor.
export function doorPoint(room, objects, door) {
  const anchor = worldAnchor(room, objects);
  const local = wallPoint(room.props?.shape, room.w, room.h, door.side, door.t);

  return { x: anchor.x + local.x, y: anchor.y + local.y };
}

// The wall edges a door can sit on, one side naming each, cardinal sides before diagonal ones; none for an ellipse.
const DOOR_SIDES = ["N", "E", "S", "W", "NE", "SE", "SW", "NW"];

// What identifies the wall a side addresses ([ROOM-10]): sides sharing it are the same wall.
function wallKey(shape, side) {
  const ends = (WALL_ENDS[shape] ?? WALL_ENDS.rect)[side];

  return outlinePolygon(shape, 1, 1) ? ends.join("-") : side;
}

function wallEdges(room) {
  const shape = room.props?.shape;
  const polygon = outlinePolygon(shape, room.w, room.h);
  if (!polygon) {
    return [];
  }

  const seen = new Set();
  const edges = [];

  for (const side of DOOR_SIDES) {
    const key = wallKey(shape, side);

    if (!seen.has(key)) {
      seen.add(key);
      const [from, to] = WALL_ENDS[shape][side];
      edges.push({ side, key, a: polygon[from], b: polygon[to] });
    }
  }

  return edges;
}

function alongEdge(edge, local) {
  const dx = edge.b.x - edge.a.x;
  const dy = edge.b.y - edge.a.y;
  const t = Math.min(1, Math.max(0, ((local.x - edge.a.x) * dx + (local.y - edge.a.y) * dy) / (dx * dx + dy * dy)));

  return { side: edge.side, t, distance: Math.hypot(edge.a.x + t * dx - local.x, edge.a.y + t * dy - local.y) };
}

function localTo(room, objects, point) {
  const anchor = worldAnchor(room, objects);

  return { x: point.x - anchor.x, y: point.y - anchor.y };
}

const ELLIPSE_SAMPLES = 64;

// The compass point nearest an angle fraction ([ROOM-10e]).
function nearestCompass(t) {
  return COMPASS[Math.round(t * COMPASS.length) % COMPASS.length];
}

// The point of an ellipse's wall nearest a local point, as an angle `t` with its side and distance ([ROOM-10d]):
// the nearest of evenly spaced angles, refined between its neighbours.
function nearestEllipsePoint(room, local) {
  const apart = (t) => {
    const at = ellipsePoint(room.w, room.h, t);
    return Math.hypot(at.x - local.x, at.y - local.y);
  };

  const step = 1 / ELLIPSE_SAMPLES;
  let best = 0;
  for (let index = 1; index < ELLIPSE_SAMPLES; index++) {
    if (apart(index * step) < apart(best)) best = index * step;
  }

  let low = best - step;
  let high = best + step;
  while (high - low > 1e-9) {
    const left = low + (high - low) / 3;
    const right = high - (high - low) / 3;
    if (apart(left) < apart(right)) high = right;
    else low = left;
  }

  const t = (((low + high) / 2) % 1 + 1) % 1;

  return { side: nearestCompass(t), t, distance: apart(t) };
}

function runsAlongAxis(edge) {
  return edge.a.x === edge.b.x || edge.a.y === edge.b.y;
}

// The wall point of a room nearest a world point, as a side, `t` and distance. With a `grid`, a wall running along
// an axis takes the `t` of the grid intersection nearest the point ([ROOM-12d]); an ellipse has no such wall.
function nearestWallPoint(room, objects, point, grid) {
  const local = localTo(room, objects, point);
  if (!outlinePolygon(room.props?.shape, 1, 1)) {
    return nearestEllipsePoint(room, local);
  }

  const [nearest] = wallEdges(room)
    .map((edge) => ({ edge, ...alongEdge(edge, local) }))
    .sort((a, b) => a.distance - b.distance);

  if (!(grid > 0) || !runsAlongAxis(nearest.edge)) {
    return nearest;
  }

  const anchor = worldAnchor(room, objects);
  const snapped = gridPoint(point, grid);

  return { ...nearest, t: alongEdge(nearest.edge, { x: snapped.x - anchor.x, y: snapped.y - anchor.y }).t };
}

function doorSpotOf(room, objects, spot) {
  return { room: room.id, side: spot.side, t: spot.t, distance: spot.distance, ...doorPoint(room, objects, spot) };
}

function isUnder(room, objects, point) {
  const local = localTo(room, objects, point);
  const polygon = outlinePolygon(room.props?.shape, room.w, room.h);

  if (polygon) {
    return insidePolygon(local, polygon);
  }

  return Math.hypot((local.x - room.w / 2) / (room.w / 2), (local.y - room.h / 2) / (room.h / 2)) <= 1;
}

// Where a door added at a world point would stand ([ROOM-12c], [UI-6]): on the wall nearest the point of the
// topmost room under it, else of the room whose wall is nearest within `reach`; null for none. `grid` snaps it
// along an axis-aligned wall ([ROOM-12d]).
export function doorSpotAt(objects, point, reach, grid) {
  const rooms = [...objects.values()].filter((object) => object.kind === "room").sort(byZThenId).reverse();
  const under = rooms.find((room) => isUnder(room, objects, point));

  if (under) {
    return doorSpotOf(under, objects, nearestWallPoint(under, objects, point, grid));
  }

  let best = null;

  for (const room of rooms) {
    const near = nearestWallPoint(room, objects, point, grid);

    if (near.distance <= reach && (best === null || near.distance < best.spot.distance)) {
      best = { room, spot: near };
    }
  }

  return best && doorSpotOf(best.room, objects, best.spot);
}

// The side and `t` a door dragged to a world point takes on its room's outline, following the nearest wall
// ([ROOM-12b]).
export function doorSlide(room, objects, point, grid) {
  const { side, t } = nearestWallPoint(room, objects, point, grid);

  return { side, t };
}

// The door attachment for a corridor endpoint at a world point: to the nearest door within `reach` ([CORR-7]),
// of the topmost room on a tie; null when no door is that close.
function doorAttachmentAt(objects, point, reach) {
  let best = null;

  for (const room of objects.values()) {
    if (room.kind !== "room") {
      continue;
    }

    for (const door of room.props?.doors ?? []) {
      const at = doorPoint(room, objects, door);
      const distance = Math.hypot(at.x - point.x, at.y - point.y);
      const closer = best === null || distance < best.distance;
      const tied = best !== null && distance === best.distance && byZThenId(room, best.room) > 0;

      if (distance <= reach && (closer || tied)) {
        best = { room, door: door.n, distance };
      }
    }
  }

  return best && { room: best.room.id, door: best.door };
}

// The Attached point for a corridor endpoint at a world point: to a door within `reach` in preference to any wall
// ([CORR-7]), else on the nearest room wall within `reach` ([CORR-5]), the topmost room on a tie; null when
// neither is that close.
export function attachmentAt(objects, point, reach) {
  const door = doorAttachmentAt(objects, point, reach);
  if (door) {
    return door;
  }

  let best = null;

  for (const room of objects.values()) {
    if (room.kind !== "room") {
      continue;
    }

    const wall = nearestWallPoint(room, objects, point);
    const closer = best === null || wall.distance < best.distance;
    const tied = best !== null && wall.distance === best.distance && byZThenId(room, best.room) > 0;

    if (wall.distance <= reach && (closer || tied)) {
      best = { room, ...wall };
    }
  }

  return best && { room: best.room.id, side: best.side, t: best.t };
}

// A Free corridor point at a world point, against the corridor's anchor.
function freePoint(anchor, at) {
  return { dx: at.x - anchor.x, dy: at.y - anchor.y };
}

// The point a corridor endpoint released with the pointer at `pointer` takes: Attached to a door, or else a wall,
// within `reach` of the unsnapped pointer ([CORR-7]), the period of the grid ([CORR-5b], [CORR-5d]), or Free at the intersection nearest it
// on `grid` ([UI-8b]). `corridor` gives the anchor.
export function endpointAt(corridor, pointer, objects, reach, grid) {
  return attachmentAt(objects, pointer, reach) ?? freePoint(corridor, gridPoint(pointer, grid));
}

export function sameCorridorPoint(a, b) {
  return a?.dx === b?.dx && a?.dy === b?.dy && a?.room === b?.room && a?.side === b?.side && a?.t === b?.t && a?.door === b?.door;
}

// The corridor drawn by clicking the world points `clicks` ([UI-3]), anchored at the first. Every point snaps to
// `grid`, but an endpoint near a door or room wall attaches to it instead ([CORR-5], [CORR-7]).
export function newCorridor(id, clicks, objects, reach, grid) {
  const anchor = gridPoint(clicks[0], grid);
  const last = clicks.length - 1;
  const points = clicks.map((click, index) => (index === 0 || index === last ? endpointAt(anchor, click, objects, reach, grid) : freePoint(anchor, gridPoint(click, grid))));

  return { id, kind: "corridor", parent: "", x: anchor.x, y: anchor.y, w: 0, h: 0, rot: 0, props: { width: CORRIDOR_WIDTH, route: "manual", points } };
}

// The doors with one more on `side` at `t`, numbered after the highest ([ROOM-11b]).
export function doorsWithAdded(doors, side, t) {
  const number = Math.max(0, ...doors.map((door) => door.n)) + 1;

  return [...doors, { side, t, n: number }];
}

export function doorsWithMoved(doors, number, side, t) {
  return doors.map((door) => (door.n === number ? { ...door, side, t } : door));
}
