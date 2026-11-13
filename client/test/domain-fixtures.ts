import type { BoardObject, FeatureObject, LineEnd, LineObject, NoteObject, OpEvent, OutlineProps, RoomObject, ShapeObject } from "../src/domain/wire";

export function room(id: string, x: number, y: number, w: number, h: number, extra: Partial<RoomObject> = {}, props: Partial<OutlineProps> = {}): RoomObject {
  return { id, kind: "room", parent: "", x, y, w, h, rot: 0, z: 1, props: { shape: "rect", label: "", color: "#d9d2c3", ...props }, ...extra };
}

export function shape(id: string, x: number, y: number, w: number, h: number, extra: Partial<ShapeObject> = {}, props: Partial<OutlineProps> = {}): ShapeObject {
  return { id, kind: "shape", parent: "", x, y, w, h, rot: 0, z: 1, props: { shape: "rect", label: "", color: "#9fc5e8", ...props }, ...extra };
}

export function note(id: string, x: number, y: number, extra: Partial<NoteObject> = {}): NoteObject {
  return { id, kind: "note", parent: "", x, y, w: 100, h: 60, rot: 0, z: 1, props: { text: "", color: "#ffd966", size: 14 }, ...extra };
}

export function feature(id: string, x: number, y: number, extra: Partial<FeatureObject> = {}): FeatureObject {
  return { id, kind: "feature", parent: "", x, y, w: 10, h: 10, rot: 0, z: 1, props: { label: "", color: "#c9a66b" }, ...extra };
}

export function line(id: string, x: number, y: number, ends: LineEnd[], extra: Partial<LineObject> = {}, route: "straight" | "elbow" = "straight"): LineObject {
  return { id, kind: "line", parent: "", x, y, w: 0, h: 0, rot: 0, z: 1, props: { width: 4, route, color: "#6b5b45", label: "", points: ends }, ...extra };
}

export function objectsOf(...objects: BoardObject[]): Map<string, BoardObject> {
  return new Map(objects.map((object) => [object.id, object]));
}

export function opEvent(seq: number, op: OpEvent["op"], effects: OpEvent["effects"] = [], clientId = "other"): OpEvent {
  return { seq, client_id: clientId, op, effects };
}
