// The JSON the server sends and accepts ([API-2], [SYNC-2], [SYNC-3], [SYNC-4]), field for field.

export interface Point {
  x: number;
  y: number;
}

export type ObjectKind = "room" | "line" | "image" | "note" | "shape" | "feature";

export type Shape = "rect" | "ellipse" | "triangle" | "hex" | "poly";

export type LineRoute = "straight" | "elbow";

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

// Rooms and shapes share one prop set ([OBJ-7], [OBJ-8]); only a polygon carries `points`.
export interface OutlineProps {
  shape: Shape;
  label: string;
  color: string;
  points?: Vertex[];
  label_at?: LabelOffset;
}

export interface PolygonProps extends OutlineProps {
  shape: "poly";
  points: Vertex[];
}

export interface LineProps {
  width: number;
  route: LineRoute;
  color: string;
  label: string;
  points: LineEnd[];
  label_at?: LabelOffset;
}

export interface FeatureProps {
  label: string;
  color: string;
  label_at?: LabelOffset;
}

export interface ImageProps {
  file: string;
  natural_w: number;
  natural_h: number;
}

export interface NoteProps {
  text: string;
  color: string;
  size: number;
}

export type Props = OutlineProps | LineProps | ImageProps | NoteProps | FeatureProps;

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

export type RoomObject = ObjectOf<"room", OutlineProps>;
export type ShapeObject = ObjectOf<"shape", OutlineProps>;
export type LineObject = ObjectOf<"line", LineProps>;
export type ImageObject = ObjectOf<"image", ImageProps>;
export type NoteObject = ObjectOf<"note", NoteProps>;
export type FeatureObject = ObjectOf<"feature", FeatureProps>;

export type BoardObject = RoomObject | ShapeObject | LineObject | ImageObject | NoteObject | FeatureObject;

export type OutlinedObject = RoomObject | ShapeObject;

export type PolygonObject = (RoomObject | ShapeObject) & { props: PolygonProps };

type WithoutZ<T> = T extends unknown ? Omit<T, "z"> & { z?: number } : never;

// An object as a client builds it for an `add`: the server assigns `z` when it is missing ([OBJ-4]).
export type NewObject = WithoutZ<BoardObject>;

export interface ChamberMeta {
  name: string;
  grid_period: number;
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

// A server-computed change to another object, carried on a delete event ([ROOM-6b], [LINE-4b]).
export interface Effect {
  id: string;
  patch: ObjectPatch;
}

// An op as a client submits it, before the op queue gives it an `op_id`.
export type AddOpDraft = { type: "add"; object: NewObject };
export type UpdateOpDraft = { type: "update"; id: string; patch: ObjectPatch };
export type DeleteOpDraft = { type: "delete"; id: string };
export type ClearOpDraft = { type: "clear" };
export type MetaOpDraft = { type: "meta"; patch: MetaPatch };

export type OpDraft = AddOpDraft | UpdateOpDraft | DeleteOpDraft | ClearOpDraft | MetaOpDraft;

export type SubmittedOp = OpDraft & { op_id: string };

// An op as applied, the way an `op` event carries it: an `add` has its `z` by then ([SYNC-3b]).
export type AddOp = { op_id: string; type: "add"; object: BoardObject };
export type UpdateOp = UpdateOpDraft & { op_id: string };
export type DeleteOp = DeleteOpDraft & { op_id: string };
export type ClearOp = ClearOpDraft & { op_id: string };
export type MetaOp = MetaOpDraft & { op_id: string };

export type Op = AddOp | UpdateOp | DeleteOp | ClearOp | MetaOp;

export interface OpEvent {
  seq: number;
  client_id: string;
  op: Op;
  effects: Effect[];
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

// The reply to an image upload ([API-1]).
export interface UploadedImage {
  file: string;
  natural_w: number;
  natural_h: number;
}
