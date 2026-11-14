// Committed board state: it changes only by applying events from the server ([SYNC-7]).

import { MIN_POLYGON_POINTS, fittedPolygon, presetPoints, worldAnchor } from "./geometry";
import type { Objects } from "./geometry";
import { LINE_PROPS } from "./lines";
import type {
  BoardObject,
  ChamberMeta,
  NewObject,
  ObjectPatch,
  OpEvent,
  OutlineProps,
  PatchField,
  Peer,
  Point,
  PolygonObject,
  Presence,
  Props,
  Snapshot,
  UploadedImage,
} from "./wire";

export interface Model {
  clientId: string;
  seq: number;
  meta: ChamberMeta;
  objects: Map<string, BoardObject>;
  peers: Peer[];
}

type NewOf<K extends NewObject["kind"]> = Extract<NewObject, { kind: K }>;

export type BoxKind = "room" | "shape";

const NOTE_DEFAULTS = { w: 100, h: 60, props: { text: "", color: "#ffd966", size: 14 } };

const BOX_PROPS: Record<BoxKind, () => OutlineProps> = {
  room: () => ({ shape: "rect", label: "", color: "#d9d2c3" }),
  shape: () => ({ shape: "rect", label: "", color: "#9fc5e8" }),
};

const IMAGE_LONGER_SIDE = 400;

const POI_DEFAULTS = { period: 10, props: { label: "", color: "#c9a66b" } };

export function defaultColorOf(kind: "room" | "shape" | "note" | "line" | "poi"): string {
  switch (kind) {
    case "room":
    case "shape":
      return BOX_PROPS[kind]().color;
    case "note":
      return NOTE_DEFAULTS.props.color;
    case "line":
      return LINE_PROPS.color;
    case "poi":
      return POI_DEFAULTS.props.color;
  }
}

// The options a placing tool starts with, the fields its popover shows ([UI-33]).
export function defaultStyleOf(kind: "room" | "shape" | "poi" | "line"): Style {
  switch (kind) {
    case "room":
    case "shape": {
      const { shape, color } = BOX_PROPS[kind]();

      return { shape, color };
    }
    case "poi":
      return { color: POI_DEFAULTS.props.color };
    case "line":
      return { route: LINE_PROPS.route };
  }
}

const RESIZABLE_KINDS = ["note", "image", "room", "shape"];

// Where and how large an object is. `rot` must join once a gesture rotates.
const PLACEMENT = ["parent", "x", "y", "w", "h"] as const;

const STYLE_FIELDS: Partial<Record<BoardObject["kind"], readonly string[]>> = {
  room: ["color", "shape"],
  shape: ["color", "shape"],
  note: ["color", "size"],
  line: ["color", "width", "route"],
  poi: ["color"],
};

export function createModel(): Model {
  return { clientId: "", seq: 0, meta: { name: "", grid_period: 0 }, objects: new Map(), peers: [] };
}

export function applySnapshot(model: Model, snapshot: Snapshot): void {
  model.clientId = snapshot.client_id;
  model.seq = snapshot.seq;
  model.meta = { ...snapshot.meta };
  model.objects = new Map(snapshot.objects.map((object) => [object.id, object]));
  model.peers = [...snapshot.peers];
}

export function applyPresence(model: Model, presence: Presence): void {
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

export function ownName(model: Model): string {
  return model.peers.find((peer) => peer.client_id === model.clientId)?.name ?? "";
}

export function applyOpEvent(model: Model, event: OpEvent): void {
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

function patchObject(model: Model, id: string, patch: ObjectPatch): void {
  const object = model.objects.get(id);
  if (object) {
    model.objects.set(id, { ...object, ...patch } as BoardObject);
  }
}

export function newNote(id: string, x: number, y: number): NewOf<"note"> {
  return { id, kind: "note", parent: "", x, y, w: NOTE_DEFAULTS.w, h: NOTE_DEFAULTS.h, rot: 0, props: { ...NOTE_DEFAULTS.props } };
}

// A dropped image keeps its aspect ratio and never exceeds the default longer side ([OBJ-10b]).
export function newImage(id: string, x: number, y: number, uploaded: UploadedImage): NewOf<"image"> {
  const scale = Math.min(1, IMAGE_LONGER_SIDE / Math.max(uploaded.natural_w, uploaded.natural_h));
  const props = { file: uploaded.file, natural_w: uploaded.natural_w, natural_h: uploaded.natural_h };

  return { id, kind: "image", parent: "", x, y, w: uploaded.natural_w * scale, h: uploaded.natural_h * scale, rot: 0, props };
}

export function newBox<K extends BoxKind>(kind: K, id: string, from: Point, to: Point, style: Style = {}): NewOf<K> {
  const props = BOX_PROPS[kind]();
  const styled = { ...props, ...styleChange({ kind, props }, style) };

  return {
    id,
    kind,
    parent: "",
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    w: Math.abs(to.x - from.x),
    h: Math.abs(to.y - from.y),
    rot: 0,
    props: styled.shape === "poly" ? { ...styled, points: presetPoints("rect") } : styled,
  } as NewOf<K>;
}

// A POI is one grid period square centered on `center` ([UI-26]); the default period stands in when the chamber has none.
export function newPoi(id: string, center: Point, period: number, style: Style = {}): NewOf<"poi"> {
  const side = period > 0 ? period : POI_DEFAULTS.period;
  const props = { ...POI_DEFAULTS.props };

  return { id, kind: "poi", parent: "", x: center.x - side / 2, y: center.y - side / 2, w: side, h: side, rot: 0, props: { ...props, ...styleChange({ kind: "poi", props }, style) } };
}

// The `poly` room or shape whose box fits world `vertices` ([UI-27b]); null for fewer than three or no area.
export function newPolygon<K extends BoxKind>(kind: K, id: string, vertices: readonly Point[], style: Style = {}): NewOf<K> | null {
  const fitted = vertices.length >= MIN_POLYGON_POINTS ? fittedPolygon(vertices) : null;
  if (!fitted) {
    return null;
  }

  const { points, ...box } = fitted;
  const props = BOX_PROPS[kind]();
  const { color } = styleChange({ kind, props }, style);

  return { id, kind, parent: "", ...box, rot: 0, props: { ...props, ...(color === undefined ? {} : { color }), shape: "poly", points } } as NewOf<K>;
}

export function isResizable(object: { kind: string }): boolean {
  return RESIZABLE_KINDS.includes(object.kind);
}

export function isPolygon<T extends BoardObject | NewObject>(object: T | null | undefined): object is T & PolygonObject {
  return (object?.kind === "room" || object?.kind === "shape") && object.props?.shape === "poly";
}

export function hasArea(object: { w: number; h: number }): boolean {
  return object.w > 0 && object.h > 0;
}

// The placement fields an op still pending has given an object: those where the object as shown differs
// from `committed`, the model's object. All of them while its add is pending and the model has none.
export function pendingPlacement(object: BoardObject | NewObject, committed: BoardObject | NewObject | undefined): PatchField[] {
  return PLACEMENT.filter((field) => object[field] !== committed?.[field]);
}

// The object a gesture pressed, restated against the parent it has by now, when another member has
// reparented it or moved that parent since: the same place in the world, in the coordinates a patch must
// use now. `pressAnchor` is where its parent stood at the press. Untouched, it is the object itself.
export function reframed<T extends BoardObject | NewObject>(object: T, pressAnchor: Point, parent: string, objects: Objects): T {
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
export function gesturePatch(object: BoardObject | NewObject, values: ObjectPatch, held: readonly PatchField[]): ObjectPatch {
  const fieldsOf = (patch: ObjectPatch): PatchField[] => Object.keys(patch) as PatchField[];
  const changed = fieldsOf(values).filter((field) => values[field] !== object[field]);
  if (changed.length === 0) {
    return {};
  }

  const fields = new Set<PatchField>([...changed, ...held]);
  if ((["parent", "x", "y"] as const).some((field) => fields.has(field))) {
    fields.add("x").add("y");
  }

  const reached: ObjectPatch = { ...object, ...values };

  return Object.fromEntries([...fields].map((field) => [field, reached[field]]));
}

// A preview is what a gesture would do to the board, kept apart from it ([SYNC-7b]): objects it
// would add, and patches to objects the model holds.
export interface Preview {
  adds: Map<string, NewObject>;
  patches: Map<string, ObjectPatch>;
  awaiting: Set<string>;
}

export function createPreview(): Preview {
  return { adds: new Map(), patches: new Map(), awaiting: new Set() };
}

// The objects to show: the model's, overlaid with the previews. The model itself is not touched.
export function previewedObjects(objects: Objects, previews: readonly Preview[]): Objects {
  if (previews.length === 0) {
    return objects;
  }

  const shown = new Map(objects);
  let top = Math.max(0, ...[...objects.values()].map((object) => object.z ?? 0));

  for (const preview of previews) {
    for (const [id, patch] of preview.patches) {
      if (shown.has(id)) {
        shown.set(id, { ...shown.get(id), ...patch } as BoardObject);
      }
    }

    for (const [id, object] of preview.adds) {
      if (!shown.has(id)) {
        top += 1;
        shown.set(id, { z: top, ...object } as BoardObject);
      }
    }
  }

  return shown;
}

// Props after `change`; a shape other than `poly` carries no points ([UI-2c]).
export function changedProps<P extends Props>(props: P, change: object): P {
  const changed: Record<string, unknown> = { ...props, ...change };

  if ("shape" in changed && changed.shape !== "poly") {
    delete changed.points;
  }

  return changed as P;
}

export type Style = Record<string, unknown>;

function propsRecord(object: { props?: unknown }): Record<string, unknown> | undefined {
  return object.props as unknown as Record<string, unknown> | undefined;
}

// The style an object passes on ([UI-23b]): its kind's style fields that it has set, `poly` never among them.
export function styleOf(object: BoardObject | NewObject): Style {
  const style: Style = {};
  const props = propsRecord(object);

  for (const field of STYLE_FIELDS[object.kind] ?? []) {
    if (props?.[field] !== undefined && !(field === "shape" && props.shape === "poly")) {
      style[field] = props[field];
    }
  }

  return style;
}

// The props change that applies `style` to `object`: only the fields its kind has, and only those that differ.
// Empty when it shares none or would change nothing.
export function styleChange(object: { kind: string; props?: unknown }, style: Style): Style {
  const change: Style = {};
  const props = propsRecord(object);

  for (const field of STYLE_FIELDS[object.kind as BoardObject["kind"]] ?? []) {
    if (field in style && props?.[field] !== style[field]) {
      change[field] = style[field];
    }
  }

  return change;
}
