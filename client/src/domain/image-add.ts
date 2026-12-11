// The client-only image add a drop or paste shows before its upload: the id and box its eventual `add` will use
// ([UI-5d]), or, while the image's size is still unread, its drop-point marker ([UI-99]). The upload's own dimensions
// replace the local pixels in props, never in the shown box ([UI-24q]).

import { pasted } from "./clipboard";
import { dropPatch, gridPoint, snapPeriod } from "./geometry";
import type { Objects } from "./geometry";
import { newImage } from "./model";
import type { NewObject, Point, UploadedImage } from "./wire";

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
