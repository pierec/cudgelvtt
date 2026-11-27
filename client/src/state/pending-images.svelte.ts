// The image adds this seat has begun but not settled: each shows a placeholder from its drop or keypress, counts as
// unconfirmed work on its own, and marks that placeholder until its add settles ([UI-5d], [UI-70c], [UI-71f]).

import { sentOps } from "../domain/batch";
import { createPreview } from "../domain/model";
import type { Preview } from "../domain/model";
import type { NewObject, SubmittedOp } from "../domain/wire";
import type { Board } from "./board.svelte";
import { unsubscribeAll } from "./emitter";
import type { Unsubscribe } from "./emitter";
import type { Sync } from "./sync.svelte";

export type PendingImagesBoard = Pick<Board, "keepPreview" | "dropPreview" | "refresh">;
export type PendingImagesSync = Pick<Sync, "settled">;

interface ImageAdd {
  object: NewObject;
  preview: Preview;
  opId: string | null;
}

export class PendingImages {
  #units = $state.raw<readonly ImageAdd[]>([]);

  private readonly board: PendingImagesBoard;
  private readonly unsubscribe: Unsubscribe;

  constructor(board: PendingImagesBoard, sync: PendingImagesSync) {
    this.board = board;
    this.unsubscribe = sync.settled.on(({ op }) => this.settled(op));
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

  // The placeholder's current box and id, which the eventual add must use ([UI-5e]).
  objectOf(id: string): NewObject | undefined {
    return this.#units.find((unit) => unit.object.id === id)?.object;
  }

  begin(object: NewObject): void {
    if (this.#units.some((unit) => unit.object.id === object.id)) {
      return;
    }

    const preview = createPreview();
    preview.adds.set(object.id, object);

    this.#units = [...this.#units, { object, preview, opId: null }];
    this.board.keepPreview(preview);
  }

  move(id: string, object: NewObject): void {
    const unit = this.#units.find((each) => each.object.id === id);
    if (unit && unit.opId === null) {
      unit.object = object;
      unit.preview.adds.set(id, object);
      this.board.refresh();
    }
  }

  issued(id: string, opId: string): void {
    const unit = this.#units.find((each) => each.object.id === id);
    if (unit) {
      unit.opId = opId;
    }
  }

  end(id: string): void {
    const unit = this.#units.find((each) => each.object.id === id);
    if (!unit) {
      return;
    }

    this.#units = this.#units.filter((each) => each !== unit);
    this.board.dropPreview(unit.preview);
  }

  dispose(): void {
    this.unsubscribe();
  }

  private settled(op: SubmittedOp): void {
    for (const sent of sentOps(op)) {
      if (sent.type === "add") {
        this.end(sent.object.id);
      }
    }
  }
}
