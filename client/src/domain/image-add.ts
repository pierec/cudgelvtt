// The client-only image add a drop or paste shows before its upload: the id and box its eventual `add` will use
// ([UI-5d]), or, while the image's size is still unread, its drop-point marker ([UI-99]). The upload's own dimensions
// replace the local pixels in props, never in the shown box ([UI-24q]).

import { pasted } from "./clipboard";
import { anchorKeepingPatches, dropPatch, gridPoint, snapPeriod, worldAnchor } from "./geometry";
import type { Objects } from "./geometry";
import { newImage } from "./model";
import type { BoardObject, NewObject, ObjectPatch, Point, UploadedImage } from "./wire";

export interface ImageSize {
  width: number;
  height: number;
}

// How an image's box sits against the point the member put it at: a drop's top-left corner, or a paste's centre
// ([UI-5], [UI-5b]); its drop-point marker sits the same way ([UI-99e]).
export type ImagePlacement = "drop" | "paste";

function localImage(id: string, size: ImageSize): NewObject {
  return newImage(id, 0, 0, { file: "", natural_w: size.width, natural_h: size.height });
}

// The drop-point marker of an add whose size is unread: an image of no size at the point, snapped as an image's
// top-left corner snaps ([UI-99c]), guessing nothing of the box.
export function imageMarker(id: string, at: Point, grid: number): NewObject {
  const point = gridPoint(at, snapPeriod("image", grid));

  return newImage(id, point.x, point.y, { file: "", natural_w: 0, natural_h: 0 });
}

export function placedImageAdd(placement: ImagePlacement, id: string, size: ImageSize, at: Point, objects: Objects, grid: number): NewObject {
  return placement === "drop" ? droppedImageAdd(id, size, at, objects, grid) : pastedImageAdd(id, size, at, objects, grid);
}

export function droppedImageAdd(id: string, size: ImageSize, at: Point, objects: Objects, grid: number): NewObject {
  const image = localImage(id, size);

  return { ...image, ...dropPatch(image, at, objects, grid) } as NewObject;
}

export function pastedImageAdd(id: string, size: ImageSize, at: Point | null, objects: Objects, grid: number): NewObject {
  const image = localImage(id, size);

  return pasted({ objects: [image], center: { x: image.w / 2, y: image.h / 2 } }, at, objects, grid, () => id).objects[0]!;
}

export function issuedImageAdd(placeholder: NewObject, uploaded: UploadedImage): NewObject {
  return { ...placeholder, props: { ...placeholder.props, file: uploaded.file, natural_w: uploaded.natural_w, natural_h: uploaded.natural_h } } as NewObject;
}

// What a change of the room, hex or frame holding a placeholder does to it: a patch, or its deletion.
export type ContainerChange = { patch: ObjectPatch } | { deleted: true } | null;

// What the committed objects going from `before` to `after` does to `placeholder` through the container holding it, as
// it would do to the image had it been added, since no op can name it ([UI-5q]). A resize or polygon edit keeps it
// where it is in the world, offset against the moved anchor ([ROOM-7b]); a container both moved and reshaped counts as
// reshaped. A frame's delete releases it to the world where it is ([FRAME-7]), and a room's or hex's delete takes it
// along ([ROOM-6c]). A move carries it through its parent and needs nothing, so neither does anything else: null.
export function containerChange(placeholder: NewObject, before: Objects, after: Objects): ContainerChange {
  const was = before.get(placeholder.parent);
  if (!was) {
    return null;
  }

  const now = after.get(was.id);
  if (!now) {
    return was.kind === "frame" ? { patch: { parent: "", ...worldAnchor(placeholder, before) } } : { deleted: true };
  }

  if (!reshaped(was, now)) {
    return null;
  }

  const objects = new Map(before).set(placeholder.id, placeholder as BoardObject);
  const patch = anchorKeepingPatches(was, { parent: now.parent, x: now.x, y: now.y }, objects).get(placeholder.id);

  return patch ? { patch } : null;
}

function reshaped(was: BoardObject, now: BoardObject): boolean {
  return was.w !== now.w || was.h !== now.h || JSON.stringify(pointsOf(was)) !== JSON.stringify(pointsOf(now));
}

function pointsOf(object: BoardObject): unknown {
  return (object.props as { points?: unknown }).points;
}
