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

export function hasArea(object) {
  return object.w > 0 && object.h > 0;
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
