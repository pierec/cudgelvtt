// The JSON the server sends and accepts ([API-2], [SYNC-2], [SYNC-3], [SYNC-4]), field for field.

export interface Point {
  x: number;
  y: number;
}

export type ObjectKind = "room" | "hex" | "line" | "image" | "note" | "poi" | "frame";

export type RoomShape = "rect" | "ellipse" | "poly";

// A POI's shape is its own enum: `point` is a POI-only shape ([OBJ-15]).
export type PoiShape = "point" | "rect" | "ellipse" | "poly";

export type Shape = RoomShape | PoiShape;

// How heavy a line is drawn: a preset the board keeps the same on screen at every zoom.
export type LineWeight = "hair" | "fine" | "bold";

export type LineDash = "solid" | "dashed" | "dotted";

// A polygon vertex as fractions of the object's `w × h` box ([OBJ-16]).
export type Vertex = Point;

// How far a drawn label sits from its default position, in world units ([OBJ-17]).
export interface LabelOffset {
  dx: number;
  dy: number;
}

// A Free end, relative to the line's anchor ([OBJ-14]).
export interface FreeEnd {
  dx: number;
  dy: number;
}

// An end attached to a whole object, which it follows ([LINE-3b]).
export interface AttachedEnd {
  object: string;
}

export type LineEnd = FreeEnd | AttachedEnd;

// Rooms and POIs carry the same props over their own shape enums ([OBJ-7], [OBJ-15]); only a polygon carries `points`.
interface ShapedProps<S extends Shape> {
  shape: S;
  label: string;
  color: string;
  points?: Vertex[];
  label_at?: LabelOffset;
}

export type RoomProps = ShapedProps<RoomShape>;

export type HexOrientation = "flat" | "pointy";

export interface HexProps {
  orientation: HexOrientation;
  label: string;
  color: string;
  label_at?: LabelOffset;
}

// The symbol drawn on a POI; a POI without one carries no `icon` ([OBJ-15c]).
export type PoiIcon = "circle" | "square" | "triangle" | "diamond" | "star" | "cross";

export interface PoiProps extends ShapedProps<PoiShape> {
  icon?: PoiIcon;
}

export type OutlineProps = RoomProps | PoiProps;

export interface PolygonProps extends ShapedProps<"poly"> {
  points: Vertex[];
}

// A point a line's curve bends through, relative to the line's anchor and fixed in the world ([OBJ-14], [LINE-6]).
export interface LineBend {
  dx: number;
  dy: number;
}

// An overlay on a line's stroke ([OBJ-14d]).
export type LineDecoration = "double" | "crossed";

// A line runs from its first end to its last through `bends`, in order; an empty `bends` is never sent ([OBJ-14c]),
// nor an empty `decorations` ([OBJ-14d]).
export interface LineProps {
  weight: LineWeight;
  dash: LineDash;
  color: string;
  label: string;
  points: LineEnd[];
  bends?: LineBend[];
  label_at?: LabelOffset;
  decorations?: LineDecoration[];
}

export interface ImageProps {
  file: string;
  natural_w: number;
  natural_h: number;
  label: string;
  label_at?: LabelOffset;
}

export interface NoteProps {
  text: string;
  color: string;
  size: number;
  wrap: boolean;
}

// One square, or one step between neighbouring hex centres, is worth `amount` of `unit` ([SCALE-1]).
export interface Scale {
  amount: number;
  unit: string;
}

// A frame groups rooms and objects under a border styled like a line's, with no fill. It sets a scale of its own only
// where it carries one ([SCALE-4]).
export interface FrameProps {
  weight: LineWeight;
  dash: LineDash;
  color: string;
  label: string;
  label_at?: LabelOffset;
  square_scale?: Scale;
  hex_scale?: Scale;
}

export type Props = RoomProps | HexProps | PoiProps | LineProps | ImageProps | NoteProps | FrameProps;

interface ObjectOf<K extends ObjectKind, P> {
  id: string;
  kind: K;
  parent: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  z: number;
  props: P;
}

export type RoomObject = ObjectOf<"room", RoomProps>;
export type HexObject = ObjectOf<"hex", HexProps>;
export type LineObject = ObjectOf<"line", LineProps>;
export type ImageObject = ObjectOf<"image", ImageProps>;
export type NoteObject = ObjectOf<"note", NoteProps>;
export type PoiObject = ObjectOf<"poi", PoiProps>;
export type FrameObject = ObjectOf<"frame", FrameProps>;

export type BoardObject = RoomObject | HexObject | LineObject | ImageObject | NoteObject | PoiObject | FrameObject;

// Rooms and hexes fill the backdrop and hold ordinary objects. Frames can hold both kinds too.
export type FilledContainerKind = "room" | "hex";
export type ContainerObject = RoomObject | HexObject | FrameObject;

export function isFilledContainer(kind: string | undefined): kind is FilledContainerKind {
  return kind === "room" || kind === "hex";
}

export type OutlinedObject = RoomObject | PoiObject;

export type PolygonObject = OutlinedObject & { props: PolygonProps };

type WithoutZ<T> = T extends unknown ? Omit<T, "z"> & { z?: number } : never;

// An object as a client builds it for an `add`: the server assigns `z` when it is missing ([OBJ-4]).
export type NewObject = WithoutZ<BoardObject>;

// The chamber's scales are null when unset ([SCALE-2]); a patch clears one with null ([SCALE-3]).
export interface ChamberMeta {
  name: string;
  skull: boolean;
  square_scale?: Scale | null;
  hex_scale?: Scale | null;
}

export type MetaPatch = Partial<ChamberMeta>;

// Only the fields a patch lists appear on the wire ([OPS-3]); `props` is replaced wholesale ([OPS-3b]).
export interface ObjectPatch {
  parent?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  rot?: number;
  z?: number;
  props?: Props;
}

export type PatchField = keyof ObjectPatch;

// A server-computed change to another object, carried on a delete event and told apart by its key: a line's two ends
// after the delete freed one or both of them ([LINE-4b]), or a patch such as a frame's release ([FRAME-7b]).
export type Effect = LineConversion | PatchEffect;

export interface LineConversion {
  id: string;
  points: LineEnd[];
}

export interface PatchEffect {
  id: string;
  patch: ObjectPatch;
}

// An op as a client submits it, before the op queue gives it an `op_id`.
export type AddOpDraft = { type: "add"; object: NewObject };
export type UpdateOpDraft = { type: "update"; id: string; kind: ObjectKind; patch: ObjectPatch };

// The update of an object, naming its kind as [API-2] requires.
export function updateOf(object: { id: string; kind: ObjectKind }, patch: ObjectPatch): UpdateOpDraft {
  return { type: "update", id: object.id, kind: object.kind, patch };
}
export type DeleteOpDraft = { type: "delete"; id: string };
export type MetaOpDraft = { type: "meta"; patch: MetaPatch };

// The ops a `batch` may hold ([OPS-12]).
export type ObjectOpDraft = AddOpDraft | UpdateOpDraft | DeleteOpDraft;
export type BatchOpDraft = { type: "batch"; ops: ObjectOpDraft[] };

// Puts back every object the op applied with `seq` changed, as it was just before that op ([OPS-16]).
export type RevertOpDraft = { type: "revert"; seq: number };

export type OpDraft = ObjectOpDraft | MetaOpDraft | BatchOpDraft | RevertOpDraft;

export type SubmittedOp = OpDraft & { op_id: string };

// An op as applied, the way an `op` event carries it: an `add` has its `z` by then ([SYNC-3b]).
export type AddOp = { op_id: string; type: "add"; object: BoardObject };
export type UpdateOp = UpdateOpDraft & { op_id: string };
export type DeleteOp = DeleteOpDraft & { op_id: string };
export type MetaOp = MetaOpDraft & { op_id: string };

// An op of a batch or a revert as applied: an `add` with its `z`, and a `delete` with its own effects and deleted children
// ([SYNC-11b], [ROOM-6d]).
export type BatchedOp = { type: "add"; object: BoardObject } | UpdateOpDraft | (DeleteOpDraft & { effects?: Effect[]; deleted?: readonly string[] });
export type BatchOp = { op_id: string; type: "batch"; ops: BatchedOp[] };

// A revert as applied: the `seq` it was sent with, and what it put back in a batch's form, its adds and updates before
// its deletes ([SYNC-3c]).
export type RevertOp = RevertOpDraft & { op_id: string; ops: BatchedOp[] };

export type Op = AddOp | UpdateOp | DeleteOp | MetaOp | BatchOp | RevertOp;

// A revert's `effects` give back the ends of lines whose ends alone it put back, applied after its ops ([SYNC-3c]).
export interface OpEvent {
  seq: number;
  client_id: string;
  op: Op;
  effects: Effect[];
  deleted?: readonly string[];
}

export interface Peer {
  client_id: string;
  name: string;
}

export interface Snapshot {
  client_id: string;
  meta: ChamberMeta;
  seq: number;
  objects: BoardObject[];
  peers: Peer[];
}

export type PresenceStatus = "join" | "leave" | "rename";

export interface Presence {
  status: PresenceStatus;
  client_id: string;
  name: string;
  count: number;
}

// One beckoned target ([BECKON-2]): an object's world box as the acting seat draws it, with its id, or a point, with no
// id and no size.
export interface BeckonTarget {
  id?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

// One signal: a member's ephemeral input, named by its `type` with that kind's keys beside it ([API-11]). A beckon
// is the only kind ([BECKON-2]).
export interface MemberSignal {
  type: "beckon";
  target: BeckonTarget;
}

// Another member beckoned ([BECKON-6]); `name` is theirs as the roster holds it.
export interface BeckonEvent {
  client_id: string;
  name: string;
  target: BeckonTarget;
}

// The reply to an image upload ([API-1]).
export interface UploadedImage {
  file: string;
  natural_w: number;
  natural_h: number;
}
