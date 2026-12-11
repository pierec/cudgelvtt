// The member's commands on objects, each sent as one action: one op and one undo step ([SYNC-12], [UNDO-3]).

import { sentOps } from "../domain/batch";
import { copyOf, holdsImage, pasted } from "../domain/clipboard";
import type { Clipping } from "../domain/clipboard";
import { changedProps, createPreview } from "../domain/model";
import type { Preview } from "../domain/model";
import { newId } from "../domain/sync";
import type { BoardObject, NewObject, ObjectOpDraft, ObjectPatch, Point, Props } from "../domain/wire";
import { updateOf } from "../domain/wire";
import type { Board } from "./board.svelte";
import type { ImageAdds } from "./image-adds.svelte";
import { reorderedZ } from "./reorder";
import { selectedObjects } from "./selected";
import type { Selection } from "./selection.svelte";
import { unsubscribeAll } from "./emitter";
import type { Unsubscribe } from "./emitter";
import type { Sync } from "./sync.svelte";

// An object and the patch a change gives it.
export interface Patching {
  object: BoardObject;
  patch: ObjectPatch;
}

// What the edits need of `Sync`: sending an action, reporting a refusal, and hearing when an op settles.
export type EditsSync = Pick<Sync, "submitAction" | "refuse" | "settled">;

// What the edits need of the board: what it shows, and showing an op's effect until it settles.
export type EditsBoard = Pick<Board, "shown" | "addPreview" | "releasePreview">;

export interface EditsPieces {
  chamberPath: string;
  sync: EditsSync;
  board: EditsBoard;
  selection: Selection;
  images: Pick<ImageAdds, "isPlaceholder" | "cancel" | "edit">;
  // The grid period what this member places now snaps to ([UI-8b]).
  grid: () => number;
}

export class Edits {
  private readonly chamberPath: string;
  private readonly sync: EditsSync;
  private readonly board: EditsBoard;
  private readonly selection: Selection;
  private readonly images: EditsPieces["images"];
  private readonly grid: () => number;
  // The objects with a delete in flight, which a second delete leaves alone.
  private readonly pendingDeletes = new Set<string>();
  private readonly unsubscribe: Unsubscribe;

  constructor({ chamberPath, sync, board, selection, images, grid }: EditsPieces) {
    this.chamberPath = chamberPath;
    this.sync = sync;
    this.board = board;
    this.selection = selection;
    this.images = images;
    this.grid = grid;

    this.unsubscribe = unsubscribeAll([
      sync.settled.on(({ op }) => {
        for (const sent of sentOps(op)) {
          if (sent.type === "delete") {
            this.pendingDeletes.delete(sent.id);
          }
        }
      }),
    ]);
  }

  // The edits no longer hear the sync's settled ops.
  dispose(): void {
    this.unsubscribe();
  }

  patch(object: BoardObject, patch: ObjectPatch): void {
    this.patches([{ object, patch }]);
  }

  // Patches several objects as one action ([SYNC-12]). An image add whose op is not yet issued takes its patch itself,
  // to carry in that op, and nothing is sent for it ([UI-5l]).
  patches(changes: readonly Patching[]): void {
    const sent = changes.filter(({ object, patch }) => !this.editedImageAdd(object.id, patch));

    this.submit(sent.map(({ object, patch }) => updateOf(object, patch)));
  }

  commitProps(id: string, change: object): void {
    const object = this.board.shown.get(id);
    if (!object) {
      return;
    }

    this.patch(object, { props: changedProps<Props>(object.props, change) });
  }

  commitSize(id: string, field: "w" | "h", value: number): void {
    const object = this.board.shown.get(id);
    if (object) {
      this.patch(object, { [field]: value });
    }
  }

  // Adds `object`, shown where it lands until its `add` is echoed or refused, and selected at the placing action.
  place(object: NewObject): void {
    this.submit([{ type: "add", object }]);
  }

  // Sends adds and updates as one action, each shown until the op is echoed or refused, and takes the adds into the
  // selection at the action, before its answer or any echo ([UI-24k], [UI-24r]); the op's id, or null when it sent
  // nothing. `selected` narrows the adds that take the selection, as when a pasted room carries its children
  // ([UI-34i]), or when they were selected before they could be sent ([UI-5b], [UI-5c]).
  submit(ops: readonly ObjectOpDraft[], selected?: readonly string[]): string | null {
    const preview = createPreview();

    for (const op of ops) {
      if (op.type === "add") {
        preview.adds.set(op.object.id, op.object);
      } else if (op.type === "update") {
        preview.patches.set(op.id, op.patch);
      }
    }

    const opId = this.sync.submitAction(ops);
    if (opId === null) {
      return null;
    }

    this.board.addPreview(preview, opId);

    const adds = selected ?? ops.flatMap((op) => (op.type === "add" ? [op.object.id] : []));

    if (adds.length > 0) {
      this.selection.placed(adds);
    }

    return opId;
  }

  // Brings the selection above everything else, or sends it below, with a `z` patch per object in one action
  // ([OBJ-4d], [SYNC-12]).
  reorderSelection(toFront: boolean): void {
    const shown = this.board.shown;
    const selected = selectedObjects(shown, this.selection.ids);
    const reordered = reorderedZ(selected, [...shown.values()], toFront);

    this.patches(reordered.map(({ id, z }) => ({ object: selected.find((object) => object.id === id)!, patch: { z } })));
  }

  // Deletes the selection with one `delete` per object, in one action ([UI-7b], [SYNC-12]); an image add whose op is
  // not yet issued is cancelled instead, sending nothing ([UI-5h]).
  deleteSelection(): void {
    const selected = this.selection.ids.filter((id) => !this.pendingDeletes.has(id));
    const cancelled = selected.filter((id) => this.images.isPlaceholder(id));
    const ids = selected.filter((id) => !cancelled.includes(id));
    const opId = this.sync.submitAction(ids.map((id) => ({ type: "delete", id })));

    for (const id of cancelled) {
      this.images.cancel(id);
    }

    if (opId === null) {
      return;
    }

    for (const id of ids) {
      this.pendingDeletes.add(id);
    }
  }

  // The selected objects as a copy, leaving out every image add whose op is not yet issued, selected or inside a
  // copied room or frame; with nothing else selected there is none and the clipboard stays ([UI-34], [UI-34c],
  // [UI-5m], [UI-5n]).
  copySelection(): Clipping | null {
    const issued = new Map([...this.board.shown].filter(([id]) => !this.images.isPlaceholder(id)));

    return copyOf(this.selection.ids, issued);
  }

  // Duplicates the selection as a paste with no pointer: one grid step right and down, one undo step, and the
  // duplicates selected at the duplicate ([UI-48], [UI-48c] to [UI-48f]). The copy comes from the model,
  // never the system clipboard ([UI-48b]).
  duplicateSelection(): void {
    const clipping = this.copySelection();
    if (clipping) {
      this.paste(clipping, this.chamberPath, null);
    }
  }

  // Adds a copy made in chamber `from` as new objects, one undo step shown and selecting the pasted objects
  // ([UI-34h], [UI-34k], [UI-24p]); a copy holding an image is refused in any other chamber, whose images it cannot
  // reach ([UI-34n]).
  paste(clipping: Clipping, from: string, at: Point | null): void {
    if (from !== this.chamberPath && holdsImage(clipping)) {
      this.sync.refuse("image_from_another_chamber");
      return;
    }

    const paste = pasted(clipping, at, this.board.shown, this.grid(), newId);

    this.submit(
      paste.objects.map((object) => ({ type: "add", object })),
      paste.selection,
    );
  }

  // Sends what a gesture came to as one action, selecting its adds at the gesture's end and keeping the gesture's
  // preview until it settles ([UI-24k], [SYNC-8], [SYNC-12], [SYNC-7b]); the op's id, or null when it sent nothing. An
  // image add whose op is not yet issued takes its update itself, as `patches` gives it ([UI-5l]).
  submitGesture(issued: readonly ObjectOpDraft[], preview: Preview | null): string | null {
    const drafts = issued.filter((op) => op.type !== "update" || !this.editedImageAdd(op.id, op.patch));
    const opId = this.sync.submitAction(drafts);

    if (preview) {
      this.board.releasePreview(preview, opId);
    }

    if (opId !== null) {
      const adds = drafts.flatMap((op) => (op.type === "add" ? [op.object.id] : []));

      if (adds.length > 0) {
        this.selection.placed(adds);
      }
    }

    return opId;
  }

  // Gives `patch` to the image add `id` when its op is not yet issued: whether it took it.
  private editedImageAdd(id: string, patch: ObjectPatch): boolean {
    if (!this.images.isPlaceholder(id)) {
      return false;
    }

    this.images.edit(id, patch);

    return true;
  }
}
