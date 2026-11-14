// The render list: every drawn geometry of the objects to show, in world coordinates, in draw order.

import { labelAnchor, offsetLabel, pathLength, pointAlong, rotatedAround, worldAnchor, worldOutline } from "../domain/geometry";
import type { Objects } from "../domain/geometry";
import { lineEnds, linePath } from "../domain/lines";
import { drawOrder } from "../domain/order";
import type { BoardObject, FeatureObject, ImageObject, LabelOffset, LineObject, NoteObject, OutlinedObject, Point } from "../domain/wire";
import { DEFAULT_NOTE_SIZE, FEATURE_LABEL_GAP_RATIO, FEATURE_LABEL_SIZE, LINE_HEIGHT_RATIO, LINE_LABEL_SIZE, NOTE_PADDING, ROOM_LABEL_SIZE } from "./style";

export type Measure = (text: string, size: number) => number;

export type Corners = [Point, Point, Point, Point];

export interface ItemLabel extends Point {
  text: string;
  size: number;
  width: number;
}

export interface NoteLine {
  text: string;
  width: number;
}

interface Labelled {
  label?: ItemLabel;
}

interface ItemBase {
  id: string;
  center: Point;
  corners: Corners;
}

export interface OutlinedItem extends ItemBase, Labelled {
  kind: "room" | "shape";
  rot: number;
  outline: Point[];
  radii?: Point;
}

export interface FeatureItem extends ItemBase, Labelled {
  kind: "feature";
}

export interface ImageItem extends ItemBase {
  kind: "image";
}

export interface NoteItem extends ItemBase {
  kind: "note";
  rot: number;
  size: number;
  lineHeight: number;
  textWidth: number;
  textHeight: number;
  lines: NoteLine[];
  clipped: boolean;
}

export interface LineItem extends ItemBase, Labelled {
  kind: "line";
  ends: Point[];
  path: Point[];
  width: number;
}

export type RenderItem = OutlinedItem | FeatureItem | ImageItem | NoteItem | LineItem;

export type BoxItem = Exclude<RenderItem, LineItem>;

export function layout(objects: Objects, measure: Measure): RenderItem[] {
  return drawOrder(objects).map((object) => renderItem(object, objects, measure));
}

export function outlinePoints(item: BoxItem): Point[] {
  return item.kind === "room" || item.kind === "shape" ? item.outline : item.corners;
}

function renderItem(object: BoardObject, objects: Objects, measure: Measure): RenderItem {
  if (object.kind === "line") {
    return lineItem(object, objects, measure);
  }

  const anchor = worldAnchor(object, objects);
  const center = { x: anchor.x + object.w / 2, y: anchor.y + object.h / 2 };

  const unrotated: Corners = [
    { x: anchor.x, y: anchor.y },
    { x: anchor.x + object.w, y: anchor.y },
    { x: anchor.x + object.w, y: anchor.y + object.h },
    { x: anchor.x, y: anchor.y + object.h },
  ];

  const base: ItemBase = { id: object.id, center, corners: unrotated.map((corner) => rotatedAround(center, corner, object.rot)) as Corners };

  switch (object.kind) {
    case "room":
    case "shape":
      return outlinedItem(base, object, objects, measure);
    case "feature":
      return featureItem(base, object, anchor, measure);
    case "note":
      return noteItem(base, object, measure);
    case "image":
      return imageItem(base, object);
  }
}

function imageItem(base: ItemBase, object: ImageObject): ImageItem {
  return { ...base, kind: object.kind };
}

function outlinedItem(base: ItemBase, object: OutlinedObject, objects: Objects, measure: Measure): OutlinedItem {
  const outline = worldOutline(object, objects);
  const label = labelOf(object.props, labelAnchor(outline, base.center), ROOM_LABEL_SIZE, measure);

  if ("polygon" in outline) {
    return { ...base, kind: object.kind, rot: outline.rot ?? 0, outline: outline.polygon, ...label };
  }

  return { ...base, kind: object.kind, rot: outline.rot, outline: [], radii: outline.radii, ...label };
}

function featureItem(base: ItemBase, object: FeatureObject, anchor: Point, measure: Measure): FeatureItem {
  const below = { x: base.center.x, y: anchor.y + object.h + FEATURE_LABEL_SIZE * FEATURE_LABEL_GAP_RATIO };

  return { ...base, kind: object.kind, ...labelOf(object.props, below, FEATURE_LABEL_SIZE, measure) };
}

function labelOf(props: { label?: string; label_at?: LabelOffset } | undefined, at: Point, size: number, measure: Measure): Labelled {
  const text = String(props?.label ?? "");

  return text ? { label: { text, ...offsetLabel(props, at), size, width: measure(text, size) } } : {};
}

function lineItem(line: LineObject, objects: Objects, measure: Measure): LineItem {
  const path = linePath(line, objects);
  const width = line.props?.width ?? 0;
  const middle = pointAlong(path, pathLength(path) / 2);
  const xs = path.map((point) => point.x);
  const ys = path.map((point) => point.y);
  const left = Math.min(...xs) - width / 2;
  const right = Math.max(...xs) + width / 2;
  const top = Math.min(...ys) - width / 2;
  const bottom = Math.max(...ys) + width / 2;

  return {
    id: line.id,
    kind: line.kind,
    center: middle,
    corners: [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }],
    ends: lineEnds(line, objects),
    path,
    width,
    ...labelOf(line.props, middle, LINE_LABEL_SIZE, measure),
  };
}

function noteItem(base: ItemBase, object: NoteObject, measure: Measure): NoteItem {
  const size = object.props?.size || DEFAULT_NOTE_SIZE;
  const lineHeight = size * LINE_HEIGHT_RATIO;
  const textWidth = Math.max(0, object.w - 2 * NOTE_PADDING);
  const lines = wrapText(String(object.props?.text ?? ""), textWidth, (text) => measure(text, size));
  const textHeight = Math.max(0, object.h - 2 * NOTE_PADDING);
  const clipped = lines.length * lineHeight > textHeight || lines.some((line) => line.width > textWidth);

  return { ...base, kind: object.kind, rot: object.rot || 0, size, lineHeight, textWidth, textHeight, lines, clipped };
}

function wrapText(text: string, maxWidth: number, measure: (text: string) => number): NoteLine[] {
  const lines: string[] = [];

  if (!text.trim()) {
    return [];
  }

  for (const paragraph of text.split("\n")) {
    let current = "";

    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = current ? `${current} ${word}` : word;

      if (current && measure(candidate) > maxWidth) {
        lines.push(current);
        current = "";
      }

      current = current ? `${current} ${word}` : word;

      while (measure(current) > maxWidth && current.length > 1) {
        let cut = current.length - 1;
        while (cut > 1 && measure(current.slice(0, cut)) > maxWidth) {
          cut -= 1;
        }
        lines.push(current.slice(0, cut));
        current = current.slice(cut);
      }
    }

    lines.push(current);
  }

  return lines.map((line) => ({ text: line, width: measure(line) }));
}
