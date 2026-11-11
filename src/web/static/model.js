// Committed board state: it changes only by applying events from the server ([SYNC-7]).

const NOTE_DEFAULTS = { w: 100, h: 60, props: { text: "", color: "#ffd966", size: 14 } };

const BOX_PROPS = {
  room: () => ({ shape: "rect", label: "", color: "#d9d2c3", doors: [] }),
  shape: () => ({ shape: "rect", color: "#9fc5e8" }),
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
  const others = model.peers.filter((peer) => peer.client_id !== presence.client_id);

  model.peers = presence.status === "join" ? [...others, { client_id: presence.client_id, name: presence.name }] : others;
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

const RESIZABLE_KINDS = ["note"];

// Corners in render-list order: top-left, top-right, bottom-right, bottom-left.
const CORNER_SIGNS = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }];

export function isResizable(object) {
  return RESIZABLE_KINDS.includes(object.kind);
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
export function positionAt(object, anchor, objects) {
  const from = worldAnchor(object, objects);

  return { x: object.x + (anchor.x - from.x), y: object.y + (anchor.y - from.y) };
}

// The patch placing an object whose anchor is `anchor` in the world: its position under the parent it has,
// or under another drop-parent, against that parent's anchor and carrying it ([ROOM-4]).
export function dropPatch(object, anchor, objects) {
  const parent = dropParent(object, anchor, objects);
  const parentId = parent ? parent.id : "";

  if (parentId === (object.parent ?? "")) {
    return positionAt(object, anchor, objects);
  }

  const origin = parent ? worldAnchor(parent, objects) : { x: 0, y: 0 };

  return { parent: parentId, x: anchor.x - origin.x, y: anchor.y - origin.y };
}
