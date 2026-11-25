// The client-only image add a drop or paste shows before its upload: the id and box its eventual `add` will use
// ([UI-5d]). The upload's own dimensions replace the local pixels in props, never in the shown box ([UI-24q]).

import { pasted } from "./clipboard";
import { dropPatch } from "./geometry";
import type { Objects } from "./geometry";
import { newImage } from "./model";
import type { NewObject, Point, UploadedImage } from "./wire";

export interface ImageSize {
  width: number;
  height: number;
}

function localImage(id: string, size: ImageSize): NewObject {
  return newImage(id, 0, 0, { file: "", natural_w: size.width, natural_h: size.height });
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
