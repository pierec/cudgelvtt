import type { BoardObject, FrameObject, FrameProps, LineBend, PoiObject, PoiProps, LineEnd, LineObject, NoteObject, OpEvent, RoomObject, RoomProps } from "../src/domain/wire";

export function room(id: string, x: number, y: number, w: number, h: number, extra: Partial<RoomObject> = {}, props: Partial<RoomProps> = {}): RoomObject {
  return { id, kind: "room", parent: "", x, y, w, h, rot: 0, z: 1, props: { shape: "rect", label: "", color: "#d9d2c3", ...props }, ...extra };
}

export function note(id: string, x: number, y: number, extra: Partial<NoteObject> = {}): NoteObject {
  return { id, kind: "note", parent: "", x, y, w: 100, h: 60, rot: 0, z: 1, props: { text: "", color: "#f2e3bd", size: 14, wrap: true }, ...extra };
}

export function poi(id: string, x: number, y: number, extra: Partial<PoiObject> = {}, props: Partial<PoiProps> = {}): PoiObject {
  return { id, kind: "poi", parent: "", x, y, w: 10, h: 10, rot: 0, z: 1, props: { shape: "rect", label: "", color: "#c9a66b", ...props }, ...extra };
}

export function point(id: string, x: number, y: number, extra: Partial<PoiObject> = {}): PoiObject {
  return poi(id, x, y, { w: 0, h: 0, ...extra }, { shape: "point" });
}

export function line(id: string, x: number, y: number, ends: LineEnd[], extra: Partial<LineObject> = {}, bends: LineBend[] = []): LineObject {
  return { id, kind: "line", parent: "", x, y, w: 0, h: 0, rot: 0, z: 1, props: { weight: "fine", dash: "solid", color: "#6b5b45", label: "", points: ends, ...(bends.length > 0 ? { bends } : {}) }, ...extra };
}

export function frame(id: string, x: number, y: number, w: number, h: number, extra: Partial<FrameObject> = {}, props: Partial<FrameProps> = {}): FrameObject {
  return { id, kind: "frame", parent: "", x, y, w, h, rot: 0, z: 1, props: { weight: "fine", dash: "dashed", color: "#4a4036", label: "", ...props }, ...extra };
}

export function objectsOf(...objects: BoardObject[]): Map<string, BoardObject> {
  return new Map(objects.map((object) => [object.id, object]));
}

export function opEvent(seq: number, op: OpEvent["op"], effects: OpEvent["effects"] = [], clientId = "other"): OpEvent {
  return { seq, client_id: clientId, op, effects };
}
