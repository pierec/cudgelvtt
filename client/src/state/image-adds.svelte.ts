// This seat's image adds, each from its drop or keypress through the file read and the upload to the add op. An add
// counts as unconfirmed work of its own from the start ([UI-70c], [UI-74e]); its placeholder shows once the image's
// size is read, or as a drop-point marker while the read takes longer than MARKER_DELAY_MS, and is marked until the add
// op settles ([UI-5d], [UI-99], [UI-71f]). Until its op is issued the member can move, label, reorder or delete it
// ([UI-5e], [UI-5h], [UI-5l], [UI-99g]).

import { sentOps } from "../domain/batch";
import { worldAnchor } from "../domain/geometry";
import { imageMarker, issuedImageAdd, placedImageAdd } from "../domain/image-add";
import type { ImagePlacement, ImageSize } from "../domain/image-add";
import { addableImage } from "../domain/image-header";
import { createPreview } from "../domain/model";
import type { Preview } from "../domain/model";
import { UPLOAD_UNANSWERED } from "../domain/sync";
import type { ImageProps, NewObject, ObjectPatch, Point, SubmittedOp, UploadedImage } from "../domain/wire";
import type { Board } from "./board.svelte";
import type { Edits } from "./edits";
import type { Unsubscribe } from "./emitter";
import type { ImageSizeOf, Timer } from "./ports";
import type { Selection } from "./selection.svelte";
import type { Sync } from "./sync.svelte";

export interface ImageAddsPieces {
  sync: Pick<Sync, "settled" | "upload" | "refuse">;
  board: Pick<Board, "shown" | "keepPreview" | "dropPreview" | "refresh">;
  selection: Pick<Selection, "placing" | "placedLater">;
  imageSize: ImageSizeOf;
  timer: Timer;
  send: Edits["send"];
}

// Where the member put an image add: the id its add will carry, the drop or paste point, how its box sits against that
// point, and the grid it snaps to.
export interface ImageAddAt {
  id: string;
  at: Point;
  placement: ImagePlacement;
  grid: () => number;
}

// An add whose size is still unread this long after its drop or keypress shows its drop-point marker, so a quick read
// goes straight to the box and never flashes a marker ([UI-99], [UI-99b]).
export const MARKER_DELAY_MS = 120;

// A file whose image size cannot be read ([UI-5j]).
export const IMAGE_UNREADABLE = "image_unreadable";
// A drop or paste carrying files, none of a type the board can add ([UI-5o]).
export const IMAGE_UNSUPPORTED = "image_unsupported";

// What the member changed on an add before its op is issued: the props they set and the `z` they gave, which its
// marker, its box and its add op all carry ([UI-5l]).
interface Edited {
  props: Partial<ImageProps>;
  z?: number;
}

// An add from its drop or keypress. `since` marks when its placing action began ([UI-24s]); `size` is the image's once
// read; `object` is what the board shows of it, its marker or its box, once it shows; `opId` is its add op once issued.
// `abort` cancels its upload and `stopWaiting` its marker's delay; `cancelled` once the member deleted it.
interface ImageAdd extends ImageAddAt {
  since: number;
  size: ImageSize | null;
  object: NewObject | null;
  preview: Preview;
  opId: string | null;
  abort: AbortController;
  stopWaiting: () => void;
  cancelled: boolean;
  edited: Edited;
}

export class ImageAdds {
  #units = $state.raw<readonly ImageAdd[]>([]);

  private readonly pieces: ImageAddsPieces;
  private readonly unsubscribe: Unsubscribe;

  constructor(pieces: ImageAddsPieces) {
    this.pieces = pieces;
    this.unsubscribe = pieces.sync.settled.on(({ op }) => this.settled(op));
  }

  // The adds the board shows, as a marker or a box.
  get ids(): readonly string[] {
    return this.#units.filter((unit) => unit.object !== null).map((unit) => unit.id);
  }

  get count(): number {
    return this.#units.length;
  }

  // Some add's op is not yet issued ([UNDO-21]).
  get unissued(): boolean {
    return this.#units.some((unit) => unit.opId === null);
  }

  // How the add `id` sits against its point while the board shows it as a drop-point marker; undefined otherwise.
  markerPlacement(id: string): ImagePlacement | undefined {
    const unit = this.unitOf(id);

    return unit?.object && unit.size === null ? unit.placement : undefined;
  }

  // A placeholder is the member's to edit only until its add op is issued; after that it is the image's preview
  // ([UI-24q]).
  isPlaceholder(id: string): boolean {
    return this.unitOf(id)?.opId === null;
  }

  // Adds the first of `files` the board can take where `where` says, or refuses them all ([UI-5o], [UI-5p]). The add
  // counts at once; the board shows its box once the size is read from the file, or its marker if that takes longer,
  // and it takes the selection when it first shows unless the member chose since ([UI-24s]). The add takes the box it
  // has once uploaded ([UI-5e]), without selecting it again ([UI-24q]). It outlasts this call only when the add was
  // issued, until that op settles; a failed read or upload ends it with a notice, a cancel without one ([UI-5g],
  // [UI-5h], [UI-5j]).
  async add(files: readonly Blob[], where: ImageAddAt): Promise<void> {
    const file = addableImage(files);
    if (!file) {
      this.pieces.sync.refuse(IMAGE_UNSUPPORTED);
      return;
    }

    const unit = this.begin(where);

    try {
      const size = await this.readSize(file);
      unit.stopWaiting();
      if (unit.cancelled) {
        return;
      }

      if (size === null) {
        this.pieces.sync.refuse(IMAGE_UNREADABLE);
        return;
      }

      unit.size = size;
      this.show(unit, placedImageAdd(unit.placement, unit.id, size, unit.at, this.pieces.board.shown, unit.grid()));

      const image = await this.upload(file, unit);
      if (image && unit.object) {
        unit.opId = this.pieces.send([{ type: "add", object: issuedImageAdd(unit.object, image) }], { select: [] });
        this.#units = [...this.#units];
      }
    } finally {
      unit.stopWaiting();
      if (unit.opId === null) {
        this.end(unit);
      }
    }
  }

  // The member deleted the add before its op was issued: its read is ignored, its upload aborted, and it ends with no
  // op and no notice ([UI-5h], [UI-5i]); the selection its action replaced returns as [UI-24n] says.
  cancel(id: string): void {
    const unit = this.unitOf(id);
    if (!unit || unit.opId !== null) {
      return;
    }

    unit.cancelled = true;
    unit.stopWaiting();
    unit.abort.abort();
    this.end(unit);
  }

  // Changes a shown placeholder before its add op is issued, as an update would, sending nothing: its place moves it
  // as `move` does, and the label, label offset and `z` stay with the add through its marker and box into its add op
  // ([UI-5l]). Its file, size and turn are the image's own.
  edit(id: string, patch: ObjectPatch): void {
    const unit = this.unitOf(id);
    if (!unit?.object || unit.opId !== null) {
      return;
    }

    if (patch.parent !== undefined || patch.x !== undefined || patch.y !== undefined) {
      this.move(id, { ...unit.object, parent: patch.parent ?? unit.object.parent, x: patch.x ?? unit.object.x, y: patch.y ?? unit.object.y } as NewObject);
    }

    const { file: _file, natural_w: _w, natural_h: _h, ...props } = (patch.props ?? {}) as Partial<ImageProps>;
    unit.edited = { props: { ...unit.edited.props, ...props }, z: patch.z ?? unit.edited.z };
    this.restate(unit, unit.object);
    this.pieces.board.refresh();
  }

  // Moves a shown placeholder before its add op is issued: a box to `object`'s box, a marker to `object`'s point in the
  // world, from which its box is placed once the size is read ([UI-5e], [UI-99g], [UI-99h]).
  move(id: string, object: NewObject): void {
    const unit = this.unitOf(id);
    if (!unit?.object || unit.opId !== null) {
      return;
    }

    if (unit.size === null) {
      unit.at = worldAnchor(object, this.pieces.board.shown);
      this.restate(unit, imageMarker(unit.id, unit.at, 0));
    } else {
      this.restate(unit, object);
    }

    this.pieces.board.refresh();
  }

  // The seat leaves: no add still waiting shows its marker, reads on into an upload or finishes its upload.
  dispose(): void {
    this.unsubscribe();

    for (const unit of this.#units) {
      unit.cancelled = true;
      unit.stopWaiting();
      unit.abort.abort();
    }
  }

  // The size, or null when it cannot be read.
  private async readSize(file: Blob): Promise<ImageSize | null> {
    try {
      return await this.pieces.imageSize(file);
    } catch {
      return null;
    }
  }

  // The uploaded image, or null once the failure is reported; a cancelled upload reports nothing.
  private async upload(file: Blob, unit: ImageAdd): Promise<UploadedImage | null> {
    const upload = await this.pieces.sync.upload(file, unit.abort.signal);

    if (unit.cancelled) {
      return null;
    }

    if ("uploaded" in upload) {
      return upload.uploaded;
    }

    this.pieces.sync.refuse("refusal" in upload ? upload.refusal : UPLOAD_UNANSWERED);

    return null;
  }

  // The add counts from now and begins its placing action; its marker waits, in the drop's or keypress's own task.
  private begin(where: ImageAddAt): ImageAdd {
    const unit: ImageAdd = {
      ...where,
      since: this.pieces.selection.placing(),
      size: null,
      object: null,
      preview: createPreview(),
      opId: null,
      abort: new AbortController(),
      stopWaiting: () => {},
      cancelled: false,
      edited: { props: {} },
    };

    this.#units = [...this.#units, unit];
    unit.stopWaiting = this.pieces.timer(() => this.show(unit, imageMarker(unit.id, unit.at, unit.grid())), MARKER_DELAY_MS);

    return unit;
  }

  // Shows the add as `object`, its marker or its box; the first time, its placing action takes the selection unless the
  // member chose since ([UI-24s]).
  private show(unit: ImageAdd, object: NewObject): void {
    const first = unit.object === null;
    this.restate(unit, object);

    if (first) {
      this.pieces.board.keepPreview(unit.preview);
      this.pieces.selection.placedLater([unit.id], unit.since);
    } else {
      this.pieces.board.refresh();
    }
  }

  private restate(unit: ImageAdd, object: NewObject): void {
    unit.object = edited(object, unit.edited);
    unit.preview.adds.set(unit.id, unit.object);
    this.#units = [...this.#units];
  }

  private end(unit: ImageAdd): void {
    if (!this.#units.includes(unit)) {
      return;
    }

    this.#units = this.#units.filter((each) => each !== unit);

    if (unit.object) {
      this.pieces.board.dropPreview(unit.preview);
    }
  }

  private settled(op: SubmittedOp): void {
    for (const sent of sentOps(op)) {
      if (sent.type === "add") {
        const unit = this.unitOf(sent.object.id);
        if (unit) {
          this.end(unit);
        }
      }
    }
  }

  private unitOf(id: string): ImageAdd | undefined {
    return this.#units.find((unit) => unit.id === id);
  }
}

function edited(object: NewObject, { props, z }: Edited): NewObject {
  return { ...object, ...(z === undefined ? {} : { z }), props: { ...object.props, ...props } } as NewObject;
}
