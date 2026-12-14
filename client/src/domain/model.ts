// Committed board state: it changes only by applying events from the server ([SYNC-7]).

import { appliedOps } from "./batch";
import type { AppliedOp } from "./batch";
import { GRID_PERIOD, MIN_POLYGON_POINTS, aspectBox, fittedPolygon, gridPoint, presetPoints, worldAnchor } from "./geometry";
import type { Objects, Size } from "./geometry";
import { hexSize, isHexOrientation, isHexToolSize } from "./hex";
import type { HexGuide } from "./hex";
import { LINE_PROPS, lineStyle } from "./lines";
import { PX_PER_UNIT } from "./view";
import type {
  BoardObject,
  ChamberMeta,
  Effect,
  FrameProps,
  HexOrientation,
  NewObject,
  ObjectKind,
  ObjectPatch,
  OpEvent,
  PatchField,
  Peer,
  PoiIcon,
  PoiProps,
  PoiShape,
  Point,
  PolygonObject,
  Presence,
  Props,
  RoomProps,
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

// The kinds a box or a polygon is drawn for, with the room tool or the POI tool ([UI-2], [UI-27]).
export type BoxKind = "room" | "poi";

interface BoxPropsOf {
  room: RoomProps;
  poi: PoiProps;
}

const NOTE_DEFAULTS = { w: 3 * GRID_PERIOD, h: 2 * GRID_PERIOD, props: { text: "", color: "#f2e3bd", size: 13, wrap: true } };

const BOX_PROPS: { [K in BoxKind]: () => BoxPropsOf[K] } = {
  room: () => ({ shape: "rect", label: "", color: "#d9d2c3" }),
  poi: () => ({ shape: "rect", label: "", color: "#c9a66b" }),
};

// The shapes each kind takes: `point` is a POI's alone ([OBJ-7], [OBJ-15]).
const SHAPES_OF: Record<BoxKind, readonly string[]> = {
  room: ["rect", "ellipse", "poly"],
  poi: ["point", "rect", "ellipse", "poly"],
};

// The icons a POI may carry, in the order the icon picker offers them ([OBJ-15c], [UI-92]).
export const POI_ICONS: readonly PoiIcon[] = ["circle", "square", "triangle", "diamond", "star", "cross"];

export function isPoiIcon(value: unknown): value is PoiIcon {
  return POI_ICONS.includes(value as PoiIcon);
}

// A POI's props carrying `icon`, or no `icon` for anything that is not one, such as `none` ([UI-92b]).
export function withIcon(props: PoiProps, icon: unknown): PoiProps {
  const { icon: _, ...rest } = props;

  return isPoiIcon(icon) ? { ...rest, icon } : rest;
}

const IMAGE_LONGER_SIDE = 10 * GRID_PERIOD;

// A new frame's border and label ([FRAME-10]).
const FRAME_PROPS = { weight: "fine", dash: "dashed", color: "#4a4036", label: "" } as const satisfies FrameProps;

const HEX_STYLE = { orientation: "flat", size: 40, color: "#d9d2c3" } as const;

export function defaultColorOf(kind: "room" | "hex" | "note" | "line" | "poi" | "frame"): string {
  switch (kind) {
    case "hex":
      return HEX_STYLE.color;
    case "frame":
      return FRAME_PROPS.color;
    case "room":
    case "poi":
      return BOX_PROPS[kind]().color;
    case "note":
      return NOTE_DEFAULTS.props.color;
    case "line":
      return LINE_PROPS.color;
  }
}

// The options a placing tool starts with, the fields its popover shows ([UI-33]).
export function defaultStyleOf(kind: "room" | "hex" | "poi" | "line" | "frame"): Style {
  switch (kind) {
    case "hex":
      return { ...HEX_STYLE };
    case "room":
    case "poi": {
      const { shape, color } = BOX_PROPS[kind]();

      return { shape, color };
    }
    case "line":
      return { weight: LINE_PROPS.weight, dash: LINE_PROPS.dash, color: LINE_PROPS.color };
    case "frame":
      return { weight: FRAME_PROPS.weight, dash: FRAME_PROPS.dash, color: FRAME_PROPS.color };
  }
}

// The shape a POI tool set to `style` places ([UI-33c]).
export function poiShapeOf(style: Style): PoiShape {
  return optionedProps("poi", style).shape;
}

// The shape a room tool set to `style` places ([UI-33c]).
export function roomShapeOf(style: Style): RoomProps["shape"] {
  return optionedProps("room", style).shape;
}

const RESIZABLE_KINDS = ["note", "image", "room", "hex", "poi", "frame"];

// Where and how large an object is. `rot` must join once a gesture rotates.
const PLACEMENT = ["parent", "x", "y", "w", "h"] as const;

export function createModel(): Model {
  return { clientId: "", seq: 0, meta: { name: "", skull: false }, objects: new Map(), peers: [] };
}

export function applySnapshot(model: Model, snapshot: Snapshot): void {
  model.clientId = snapshot.client_id;
  model.seq = snapshot.seq;
  model.meta = { ...snapshot.meta, skull: snapshot.meta.skull === true };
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
  for (const { op, effects, deleted } of appliedOps(event)) {
    if (op.type === "meta") {
      const patch = op.patch;
      model.meta = { ...model.meta, ...patch, skull: typeof patch.skull === "boolean" ? patch.skull : model.meta.skull };
    } else {
      applyToObjects(model.objects, op, effects, deleted);
    }
  }

  model.seq = event.seq;
}

// Applies one op as applied, its effects and its deleted children to `objects` ([LINE-4b], [ROOM-6d]); a revert
// applies only its effects, after the ops it holds ([SYNC-3c]).
export function applyToObjects(objects: Map<string, BoardObject>, op: AppliedOp, effects: readonly Effect[], deleted: readonly string[] = []): void {
  switch (op.type) {
    case "add":
      objects.set(op.object.id, op.object);
      break;

    case "update":
      patchObject(objects, op.id, op.patch);
      break;

    case "delete":
      objects.delete(op.id);
      for (const id of deleted) {
        objects.delete(id);
      }
      break;
  }

  for (const effect of effects) {
    applyEffect(objects, effect);
  }
}

// A line conversion sets the line's ends and keeps its other props ([LINE-4b]); any other effect is a patch.
function applyEffect(objects: Map<string, BoardObject>, effect: Effect): void {
  if (!("points" in effect)) {
    patchObject(objects, effect.id, effect.patch);
    return;
  }

  const line = objects.get(effect.id);
  if (line?.kind === "line") {
    objects.set(effect.id, { ...line, props: { ...line.props, points: effect.points } });
  }
}

function patchObject(objects: Map<string, BoardObject>, id: string, patch: ObjectPatch): void {
  const object = objects.get(id);
  if (object) {
    objects.set(id, { ...object, ...patch } as BoardObject);
  }
}

export function newNote(id: string, x: number, y: number): NewOf<"note"> {
  return { id, kind: "note", parent: "", x, y, w: NOTE_DEFAULTS.w, h: NOTE_DEFAULTS.h, rot: 0, props: { ...NOTE_DEFAULTS.props } };
}

// A dropped or pasted image starts at its file's pixel size at 100% zoom, shrunk to fit IMAGE_LONGER_SIDE, keeping its
// aspect ratio ([OBJ-10b]).
export function newImage(id: string, x: number, y: number, uploaded: UploadedImage): NewOf<"image"> {
  const scale = Math.min(1 / PX_PER_UNIT, IMAGE_LONGER_SIDE / Math.max(uploaded.natural_w, uploaded.natural_h));
  const props = { file: uploaded.file, natural_w: uploaded.natural_w, natural_h: uploaded.natural_h, label: "" };

  return { id, kind: "image", parent: "", x, y, w: uploaded.natural_w * scale, h: uploaded.natural_h * scale, rot: 0, props };
}

// The props of a `kind` placed with the tool options `style`: its color and shape, and a POI's icon ([UI-33c],
// [UI-92d]).
function optionedProps<K extends BoxKind>(kind: K, style: Style): BoxPropsOf[K] {
  const props = BOX_PROPS[kind]();
  const color = typeof style.color === "string" ? { color: style.color } : {};
  const shape = SHAPES_OF[kind].includes(style.shape as string) ? { shape: style.shape } : {};
  const icon = kind === "poi" && isPoiIcon(style.icon) ? { icon: style.icon } : {};

  return { ...props, ...color, ...shape, ...icon } as BoxPropsOf[K];
}

export function newBox<K extends BoxKind>(kind: K, id: string, from: Point, to: Point, style: Style = {}): NewOf<K> {
  const styled = optionedProps(kind, style);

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

// The frame a drag from `from` to `to` with the frame tool set to `style` draws, always world-parented ([FRAME-3c]),
// with the border the tool names and an empty label ([FRAME-10]).
export function newFrame(id: string, from: Point, to: Point, style: Style = {}): Extract<NewObject, { kind: "frame" }> {
  return {
    id,
    kind: "frame",
    parent: "",
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    w: Math.abs(to.x - from.x),
    h: Math.abs(to.y - from.y),
    rot: 0,
    props: { ...lineStyle(style, FRAME_PROPS), label: FRAME_PROPS.label },
  };
}

// In world units, the size a click places when the tool options name none: a room four by three squares, a POI half
// a square ([UI-33g]).
const PLACED_SIZES: Record<BoxKind, { w: number; h: number }> = {
  room: { w: 4 * GRID_PERIOD, h: 3 * GRID_PERIOD },
  poi: { w: GRID_PERIOD / 2, h: GRID_PERIOD / 2 },
};

function positiveOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

// The size a click with the `kind` tool places: the tool options' `w` and `h`, else the kind's default.
export function placedSizeOf(kind: BoxKind, style: Style): { w: number; h: number } {
  const placed = PLACED_SIZES[kind];

  return { w: positiveOr(style.w, placed.w), h: positiveOr(style.h, placed.h) };
}

export function hexToolGuide(style: Style): HexGuide {
  const orientation = isHexOrientation(style.orientation) ? style.orientation : HEX_STYLE.orientation;

  return { kind: "hex", orientation, size: isHexToolSize(style.size, orientation) ? style.size : HEX_STYLE.size };
}

function hexOf(id: string, { x, y, w, h }: Point & Size, orientation: HexOrientation, style: Style): NewOf<"hex"> {
  const color = typeof style.color === "string" ? style.color : HEX_STYLE.color;

  return { id, kind: "hex", parent: "", x, y, w, h, rot: 0, props: { orientation, color, label: "" } };
}

// The hex a click with the hex tool set to `style` stamps, centered on `center` ([HEX-3]).
export function newHex(id: string, center: Point, style: Style): NewOf<"hex"> {
  const { orientation, size } = hexToolGuide(style);
  const { w, h } = hexSize(orientation, size);

  return hexOf(id, { x: center.x - w / 2, y: center.y - h / 2, w, h }, orientation, style);
}

// The hex a drag from `from` to `to` with the hex tool draws, of the tool's orientation and color but not its size
// ([HEX-11]).
export function newDrawnHex(id: string, from: Point, to: Point, style: Style): NewOf<"hex"> {
  const { orientation } = hexToolGuide(style);

  return hexOf(id, aspectBox(from, to, hexSize(orientation, 1)), orientation, style);
}

// A room placed by a click centered on `center` ([UI-60]): of the tool's shape and size, its top-left corner then
// snapped to the nearest intersection of `grid` (0 without snapping), keeping its size.
export function newClickedRoom(id: string, center: Point, grid: number, style: Style = {}): NewOf<"room"> {
  const { w, h } = placedSizeOf("room", style);
  const corner = gridPoint({ x: center.x - w / 2, y: center.y - h / 2 }, grid);

  return newBox("room", id, corner, { x: corner.x + w, y: corner.y + h }, style);
}

// A POI placed by a click centered on `center` ([UI-26], [UI-26h]): a `point` there, or a `rect` or `ellipse` of the placed size.
export function newPoi(id: string, center: Point, style: Style = {}): NewOf<"poi"> {
  const props = optionedProps("poi", style);

  if (props.shape === "point") {
    return { id, kind: "poi", parent: "", x: center.x, y: center.y, w: 0, h: 0, rot: 0, props };
  }

  const { w, h } = placedSizeOf("poi", style);

  return { id, kind: "poi", parent: "", x: center.x - w / 2, y: center.y - h / 2, w, h, rot: 0, props };
}

// The `poly` room or POI whose box fits world `vertices` ([UI-27b]); null for fewer than three or no area. It takes the
// tool's color and stays `poly` ([UI-33c]).
export function newPolygon<K extends BoxKind>(kind: K, id: string, vertices: readonly Point[], style: Style = {}): NewOf<K> | null {
  const fitted = vertices.length >= MIN_POLYGON_POINTS ? fittedPolygon(vertices) : null;
  if (!fitted) {
    return null;
  }

  const { points, ...box } = fitted;

  return { id, kind, parent: "", ...box, rot: 0, props: { ...optionedProps(kind, style), shape: "poly", points } } as NewOf<K>;
}

// The patch that gives a room or POI the shape `shape` ([UI-2c], [UI-2d], [UI-31e]). Picking `polygon` traces the
// outline it had; a POI made a `point` collapses to the center of its box, and a `point` given an outline grows a box
// half a square on a side around it.
export function shapePatch(object: BoardObject, shape: string): ObjectPatch {
  if (object.kind !== "room" && object.kind !== "poi") {
    return {};
  }

  const current = object.props.shape;
  const traced = current === "ellipse" ? "ellipse" : "rect";
  const props = changedProps<Props>(object.props, shape === "poly" ? { shape, points: presetPoints(traced) } : { shape });

  if (object.kind === "poi" && shape === "point") {
    return { parent: object.parent, x: object.x + object.w / 2, y: object.y + object.h / 2, w: 0, h: 0, props };
  }

  if (object.kind === "poi" && current === "point") {
    const side = GRID_PERIOD / 2;

    return { parent: object.parent, x: object.x - side / 2, y: object.y - side / 2, w: side, h: side, props };
  }

  return { props };
}

function propsRecord(object: { props?: unknown }): Record<string, unknown> | undefined {
  return object.props as unknown as Record<string, unknown> | undefined;
}

// Whether an object has resize handles: a `point` POI has no box to resize.
export function isResizable(object: { kind: string; props?: unknown }): boolean {
  return RESIZABLE_KINDS.includes(object.kind) && propsRecord(object)?.shape !== "point";
}

export function isPolygon<T extends BoardObject | NewObject>(object: T | null | undefined): object is T & PolygonObject {
  return (object?.kind === "room" || object?.kind === "poi") && object.props?.shape === "poly";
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
// - a position is one value, so `x` and `y` travel together and with a new parent ([ROOM-4]).
//   A hex and its children always name the parent their coordinates are in, even if unchanged.
export function gesturePatch(object: BoardObject | NewObject, values: ObjectPatch, held: readonly PatchField[], parentKind?: ObjectKind): ObjectPatch {
  const fieldsOf = (patch: ObjectPatch): PatchField[] => Object.keys(patch) as PatchField[];
  const changed = fieldsOf(values).filter((field) => values[field] !== object[field]);
  if (changed.length === 0) {
    return {};
  }

  const fields = new Set<PatchField>([...changed, ...held]);
  if ((["parent", "x", "y"] as const).some((field) => fields.has(field))) {
    fields.add("x").add("y");
    if (object.kind === "hex" || parentKind === "hex") {
      fields.add("parent");
    }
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
