// This seat's image adds, each from its drop or keypress through the file read and the upload to the add op. An add
// counts as unconfirmed work of its own from the start ([UI-70c], [UI-74e]); its placeholder shows once the image's
// size is read, or as a drop-point marker while the read takes longer than MARKER_DELAY_MS, and is marked until the add
// op settles ([UI-5d], [UI-99], [UI-71f]). Until its op is issued the member can move, label, reorder or delete it
// ([UI-5e], [UI-5h], [UI-5l], [UI-99g]), and it goes where the image would go as the board changes around it ([UI-5q]).

import { sentOps } from "../domain/batch";
import { worldAnchor } from "../domain/geometry";
import type { Objects } from "../domain/geometry";
import { containerChange, imageMarker, issuedImageAdd, placedImageAdd } from "../domain/image-add";
import type { ImagePlacement, ImageSize } from "../domain/image-add";
import { addableImage } from "../domain/image-header";
import { createPreview } from "../domain/model";
import type { Preview } from "../domain/model";
import type { Outcome } from "../domain/sync";
import { UPLOAD_UNANSWERED } from "../domain/sync";
import type { ImageProps, NewObject, ObjectPatch, Point, SubmittedOp, UploadedImage } from "../domain/wire";
import type { Board } from "./board.svelte";
import type { Edits } from "./edits";
import { unsubscribeAll } from "./emitter";
import type { Unsubscribe } from "./emitter";
import type { ImageSizeOf, Timer } from "./ports";
import type { Selection } from "./selection.svelte";
import type { Sync } from "./sync.svelte";

export interface ImageAddsPieces {
  sync: Pick<Sync, "model" | "settled" | "opApplied" | "replaced" | "upload" | "refuse">;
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
// A line end released on an image whose add op is not yet issued ([UI-5t]).
export const IMAGE_UPLOADING = "image_uploading";

// What the member changed on an add before its op is issued: the props they set and the `z` they gave, which its
// marker, its box and its add op all carry ([UI-5l]).
interface Edited {
  props: Partial<ImageProps>;
  z?: number;
}

// Where an add is: the world point a marker holds, from which its box is placed once the size is read ([UI-99h]),
// what the board shows of it, and the member's edits, which that object carries.
interface Place {
  at: Point;
  object: NewObject;
  edited: Edited;
}

// A change to the add waiting behind this seat's actions not yet answered, in the order made: the part of action
// `opId` that changes it, or, with no `opId`, a change that sends nothing. `outcome` is how its action was answered,
// none yet; a change that sends nothing counts as applied. A change takes effect once every change before it has been
// answered, as the server orders the image's updates ([UI-5q]).
interface Awaiting {
  opId: string | null;
  patch: ObjectPatch;
  outcome: "applied" | "refused" | null;
}

// An add from its drop or keypress. `since` marks when its placing action began ([UI-24s]); `size` is the image's once
// read; `object` is what the board shows of it, its marker or its box, once it shows, as the actions that applied left
// it; `awaiting` are the changes of actions not yet answered and `dragged` where a drag of it has it, which the board
// shows over it; `opId` is its add op once issued. `abort` cancels its upload and `stopWaiting` its marker's delay;
// `cancelled` once the member deleted it.
interface ImageAdd extends ImageAddAt {
  since: number;
  size: ImageSize | null;
  object: NewObject | null;
  awaiting: Awaiting[];
  dragged: NewObject | null;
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
    this.unsubscribe = unsubscribeAll([
      pieces.sync.settled.on(({ op, outcome }) => this.settled(op, outcome)),
      pieces.sync.opApplied.on(({ before, after }) => this.committedChanged(before, after)),
      pieces.sync.replaced.on(({ before, after }) => this.committedChanged(before, after)),
    ]);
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
  // and it takes the selection when it first shows unless the member chose since ([UI-24s]). The add takes the box the
  // board shows once uploaded ([UI-5e]), without selecting it again ([UI-24q]). It outlasts this call only when the
  // add was issued, until that op settles; a failed read or upload ends it with a notice, a cancel without one
  // ([UI-5g], [UI-5h], [UI-5j]).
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

      this.sized(unit, size);

      const image = await this.upload(file, unit);
      if (image && unit.object) {
        const object = this.shownOf(unit);
        Object.assign(unit, { object, awaiting: [], dragged: null });
        this.restate(unit);
        unit.opId = this.pieces.send([{ type: "add", object: issuedImageAdd(object, image) }], { select: [] });
        this.#units = [...this.#units];
      }
    } finally {
      unit.stopWaiting();
      if (unit.opId === null) {
        this.end(unit);
      }
    }
  }

  // The member deleted the add before its op was issued, or a delete took the container holding it: its read is
  // ignored, its upload aborted, and it ends with no op and no notice ([UI-5h], [UI-5i], [UI-5q]); the selection its
  // action replaced returns as [UI-24n] says.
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

  // Changes a shown placeholder before its add op is issued, as an update would, sending nothing ([UI-5e], [UI-5l]):
  // as part of this seat's action `opId`, once that action applies, so a refused action leaves it as it was, and
  // otherwise once every earlier action changing it is answered, at once when there is none ([UI-5q]).
  edit(id: string, patch: ObjectPatch, opId: string | null = null): void {
    const unit = this.unitOf(id);
    if (!unit?.object || unit.opId !== null) {
      return;
    }

    if (opId === null && unit.awaiting.length === 0) {
      this.commit(unit, patch);
    } else {
      unit.awaiting.push({ opId, patch, outcome: opId === null ? "applied" : null });
    }

    this.restate(unit);
    this.pieces.board.refresh();
  }

  // Shows a placeholder where a drag of it has it before its add op is issued, until `null` ends the drag: a box at
  // `object`'s box, a marker at `object`'s point in the world. Only the drag's update moves the placeholder itself
  // ([UI-5e], [UI-99g], [UI-5r]).
  drag(id: string, object: NewObject | null): void {
    const unit = this.unitOf(id);
    if (!unit?.object || unit.opId !== null) {
      return;
    }

    unit.dragged = object && (unit.size === null ? imageMarker(unit.id, worldAnchor(object, this.pieces.board.shown), 0) : object);
    this.restate(unit);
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
      awaiting: [],
      dragged: null,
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

  // The size is read: the add shows its box, placed from the point it holds, and each change still to apply or drag
  // under way that moves its marker places its box from where that change takes the marker ([UI-99h], [UI-99i]).
  private sized(unit: ImageAdd, size: ImageSize): void {
    const boxAt = (at: Point): NewObject => placedImageAdd(unit.placement, unit.id, size, at, this.pieces.board.shown, unit.grid());
    let place = this.committedPlace(unit);

    if (place) {
      unit.awaiting = unit.awaiting.map((awaiting) => {
        place = this.patched(unit, place!, awaiting.patch);
        if (!movesPlace(awaiting.patch)) {
          return awaiting;
        }

        const { parent, x, y } = boxAt(place.at);

        return { ...awaiting, patch: { ...awaiting.patch, parent, x, y } };
      });
    }

    unit.dragged = unit.dragged && boxAt(worldAnchor(unit.dragged, this.pieces.board.shown));
    unit.size = size;
    this.show(unit, boxAt(unit.at));
  }

  // Shows the add as `object`, its marker or its box; the first time, its placing action takes the selection unless the
  // member chose since ([UI-24s]).
  private show(unit: ImageAdd, object: NewObject): void {
    const first = unit.object === null;
    unit.object = edited(object, unit.edited);
    this.restate(unit);

    if (first) {
      this.pieces.board.keepPreview(unit.preview);
      this.pieces.selection.placedLater([unit.id], unit.since);
    } else {
      this.pieces.board.refresh();
    }
  }

  private restate(unit: ImageAdd): void {
    unit.preview.adds.set(unit.id, this.shownOf(unit));
    this.#units = [...this.#units];
  }

  // What the board shows of a shown add: where a drag has it, else where the actions not yet answered take it.
  private shownOf(unit: ImageAdd): NewObject {
    const shown = unit.awaiting.filter(({ outcome }) => outcome !== "refused");
    const place = shown.reduce((reached, { patch }) => this.patched(unit, reached, patch), this.committedPlace(unit)!);

    return unit.dragged ? edited(unit.dragged, place.edited) : place.object;
  }

  private committedPlace(unit: ImageAdd): Place | null {
    return unit.object && { at: unit.at, object: unit.object, edited: unit.edited };
  }

  private commit(unit: ImageAdd, patch: ObjectPatch): void {
    const { at, object, edited } = this.patched(unit, this.committedPlace(unit)!, patch);
    Object.assign(unit, { at, object, edited });
  }

  // The place `patch` takes an add to from `place`, as an update would: a marker's point moves to where the patch puts
  // it in the world, a box takes the patch's place, and the label, label offset and `z` stay with the add through its
  // marker and box into its add op ([UI-99g], [UI-5l]). Its file, size and turn are the image's own.
  private patched(unit: ImageAdd, place: Place, patch: ObjectPatch): Place {
    let { at, object } = place;

    if (movesPlace(patch)) {
      const moved = { ...object, parent: patch.parent ?? object.parent, x: patch.x ?? object.x, y: patch.y ?? object.y } as NewObject;

      if (unit.size === null) {
        at = worldAnchor(moved, this.pieces.board.shown);
        object = imageMarker(unit.id, at, 0);
      } else {
        object = moved;
      }
    }

    const { file: _file, natural_w: _w, natural_h: _h, ...props } = (patch.props ?? {}) as Partial<ImageProps>;
    const edits = { props: { ...place.edited.props, ...props }, z: patch.z ?? place.edited.z };

    return { at, object: edited(object, edits), edited: edits };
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

  // An add ends once its op settles. This seat's action that changes an add answers its changes, and the answered changes
  // at the front of the add's queue take effect in order: an applied one is given to the add, unless the parent it names
  // is gone by then, as when another member deleted it first, and a refused one leaves it as it was ([UI-5q]).
  private settled(op: SubmittedOp, outcome: Required<Outcome>): void {
    for (const sent of sentOps(op)) {
      if (sent.type === "add") {
        const unit = this.unitOf(sent.object.id);
        if (unit) {
          this.end(unit);
        }
      }
    }

    const answer = outcome.refusal === null && !outcome.unsent ? "applied" : "refused";

    for (const unit of this.#units) {
      const answered = unit.awaiting.filter((awaiting) => awaiting.opId === op.op_id);
      if (answered.length === 0) {
        continue;
      }

      answered.forEach((awaiting) => (awaiting.outcome = answer));
      this.takeAnswered(unit);
      this.restate(unit);
      this.pieces.board.refresh();
    }
  }

  private takeAnswered(unit: ImageAdd): void {
    const committed = this.pieces.sync.model.objects;

    while (unit.awaiting[0]?.outcome) {
      const { patch, outcome } = unit.awaiting.shift()!;

      if (outcome === "applied" && (!patch.parent || committed.has(patch.parent))) {
        this.commit(unit, patch);
      }
    }
  }

  // The committed objects went from `before` to `after`, by an op or a snapshot: each placeholder goes where the
  // container holding it takes the image it stands for ([UI-5q]). An action of this seat's own that changes the add
  // applies its change after this, once it settles.
  private committedChanged(before: Objects, after: Objects): void {
    for (const unit of this.#units) {
      if (!unit.object || unit.opId !== null) {
        continue;
      }

      const change = containerChange(unit.object, before, after);
      if (change === null) {
        continue;
      }

      if ("deleted" in change) {
        this.cancel(unit.id);
      } else {
        this.commit(unit, change.patch);
        this.restate(unit);
        this.pieces.board.refresh();
      }
    }
  }

  private unitOf(id: string): ImageAdd | undefined {
    return this.#units.find((unit) => unit.id === id);
  }
}

function movesPlace(patch: ObjectPatch): boolean {
  return patch.parent !== undefined || patch.x !== undefined || patch.y !== undefined;
}

function edited(object: NewObject, { props, z }: Edited): NewObject {
  return { ...object, ...(z === undefined ? {} : { z }), props: { ...object.props, ...props } } as NewObject;
}
