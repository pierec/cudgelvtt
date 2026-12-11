// This seat's image adds, each from its drop or keypress through the upload to the add op. Until that op settles it
// shows a placeholder, counts as unconfirmed work on its own, and marks that placeholder ([UI-5d], [UI-70c], [UI-71f]).

import { sentOps } from "../domain/batch";
import { issuedImageAdd } from "../domain/image-add";
import type { ImageSize } from "../domain/image-add";
import { createPreview } from "../domain/model";
import type { Preview } from "../domain/model";
import { UPLOAD_UNANSWERED } from "../domain/sync";
import type { NewObject, SubmittedOp, UploadedImage } from "../domain/wire";
import type { Board } from "./board.svelte";
import type { Edits } from "./edits";
import type { Unsubscribe } from "./emitter";
import type { ImageSizeOf } from "./ports";
import type { Selection } from "./selection.svelte";
import type { Sync } from "./sync.svelte";

export interface ImageAddsPieces {
  sync: Pick<Sync, "settled" | "upload" | "refuse">;
  board: Pick<Board, "keepPreview" | "dropPreview" | "refresh">;
  selection: Pick<Selection, "placed">;
  imageSize: ImageSizeOf;
  submit: Edits["submit"];
}

interface ImageAdd {
  object: NewObject;
  preview: Preview;
  opId: string | null;
}

export class ImageAdds {
  #units = $state.raw<readonly ImageAdd[]>([]);

  private readonly pieces: ImageAddsPieces;
  private readonly unsubscribe: Unsubscribe;

  constructor(pieces: ImageAddsPieces) {
    this.pieces = pieces;
    this.unsubscribe = pieces.sync.settled.on(({ op }) => this.settled(op));
  }

  // The drop or keypress showed and selected its placeholder, which counts from now on.
  get ids(): readonly string[] {
    return this.#units.map((unit) => unit.object.id);
  }

  get count(): number {
    return this.#units.length;
  }

  // A placeholder is editable only until its add op is issued; after that it is the image's preview ([UI-24q]).
  isPlaceholder(id: string): boolean {
    return this.#units.some((unit) => unit.object.id === id && unit.opId === null);
  }

  // Adds the image in `file` where `placeAt` puts one of its size. The placeholder shows and is selected at once
  // ([UI-5c], [UI-24k]) while the file uploads, and the add takes the box it has by then ([UI-5e]), without selecting
  // it again ([UI-24q]). It outlasts this call only when the add was issued, until that op settles. Every other way out
  // ends it ([UI-5g]).
  async add(file: Blob, placeAt: (size: ImageSize) => NewObject): Promise<void> {
    const unit = this.begin(placeAt(await this.pieces.imageSize(file)));
    const { id } = unit.object;

    try {
      this.pieces.selection.placed([id]);

      const image = await this.upload(file);
      unit.opId = image && this.pieces.submit([{ type: "add", object: issuedImageAdd(unit.object, image) }], []);
    } finally {
      if (unit.opId === null) {
        this.end(id);
      }
    }
  }

  move(id: string, object: NewObject): void {
    const unit = this.#units.find((each) => each.object.id === id);
    if (unit && unit.opId === null) {
      unit.object = object;
      unit.preview.adds.set(id, object);
      this.pieces.board.refresh();
    }
  }

  dispose(): void {
    this.unsubscribe();
  }

  // The uploaded image, or null once the failure is reported.
  private async upload(file: Blob): Promise<UploadedImage | null> {
    const upload = await this.pieces.sync.upload(file);

    if ("uploaded" in upload) {
      return upload.uploaded;
    }

    this.pieces.sync.refuse("refusal" in upload ? upload.refusal : UPLOAD_UNANSWERED);

    return null;
  }

  private begin(object: NewObject): ImageAdd {
    const preview = createPreview();
    preview.adds.set(object.id, object);
    const unit: ImageAdd = { object, preview, opId: null };

    this.#units = [...this.#units, unit];
    this.pieces.board.keepPreview(preview);

    return unit;
  }

  private end(id: string): void {
    const unit = this.#units.find((each) => each.object.id === id);
    if (!unit) {
      return;
    }

    this.#units = this.#units.filter((each) => each !== unit);
    this.pieces.board.dropPreview(unit.preview);
  }

  private settled(op: SubmittedOp): void {
    for (const sent of sentOps(op)) {
      if (sent.type === "add") {
        this.end(sent.object.id);
      }
    }
  }
}
