// The member's commands on objects, each sent as one action: one op and one undo step ([SYNC-12], [UNDO-3]).

import { sentOps } from "../domain/batch";
import { copyOf, holdsImage, pasted } from "../domain/clipboard";
import type { Clipping } from "../domain/clipboard";
import { changedProps, createPreview } from "../domain/model";
import type { Preview } from "../domain/model";
import { newId } from "../domain/sync";
import type { BoardObject, ObjectOpDraft, ObjectPatch, Point, Props, UpdateOpDraft } from "../domain/wire";
import { isFilledContainer, updateOf } from "../domain/wire";
import type { Board } from "./board.svelte";
import type { ImageAdds } from "./image-adds.svelte";
import { reorderedZ } from "./reorder";
import { selectedObjects } from "./selected";
import type { Selection } from "./selection.svelte";
import { unsubscribeAll } from "./emitter";
import type { Unsubscribe } from "./emitter";
import { EDITS_PAUSED } from "./sync.svelte";
import type { Sync } from "./sync.svelte";

// An object and the patch a change gives it.
export interface Patching {
  object: BoardObject;
  patch: ObjectPatch;
}

// How an action is sent besides its ops: `preview` is the gesture's own preview, held since its press, which shows the
// action instead of one made from its ops; `select` names the adds that take the selection instead of all of them.
export interface Sending {
  preview?: Preview;
  select?: readonly string[];
}

// What the edits need of `Sync`: whether edits are paused, sending an action, reporting a refusal, and hearing when an
// op settles.
export type EditsSync = Pick<Sync, "editsPaused" | "submitAction" | "refuse" | "settled">;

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

  // Patches several objects as one action ([SYNC-12]).
  patches(changes: readonly Patching[]): void {
    this.send(changes.map(({ object, patch }) => updateOf(object, patch)));
  }

  commitProps(id: string, change: object): void {
    const object = this.board.shown.get(id);
    if (!object) {
      return;
    }

    this.patch(object, { props: changedProps<Props>(object.props, change) });
  }

  // Sends the ops of one action as one op ([SYNC-12]), shown until it is echoed or refused ([SYNC-7b]); its adds take
  // the selection at the action, before its answer or any echo ([UI-24k], [UI-24r]), unless `select` narrows them, as
  // when a pasted room carries its children ([UI-34i]), or when they were selected before they could be sent ([UI-5b],
  // [UI-5c]). An update of an image add whose op is not yet issued is given to that add, to carry in its op, once the
  // rest of the action applies, or at once when there is no rest, and nothing is sent for it ([UI-5l], [UI-5q]). While
  // edits are paused, an action with any op is refused whole, its image adds' updates included, and its preview
  // discarded ([SYNC-15], [SYNC-15d], [UI-5r]); an action of none stays silent. The op's id, or null when it sent
  // nothing.
  send(ops: readonly ObjectOpDraft[], { preview, select }: Sending = {}): string | null {
    const imageAddEdits = ops.filter((op): op is UpdateOpDraft => op.type === "update" && this.images.isPlaceholder(op.id));
    const drafts = ops.filter((op) => !imageAddEdits.includes(op as UpdateOpDraft));
    const opId = this.refusedWhilePaused(ops) ? null : this.issue(drafts, imageAddEdits);

    if (preview) {
      this.board.releasePreview(preview, opId);
    } else if (opId !== null) {
      this.board.addPreview(previewOf(drafts), opId);
    }

    const adds = select ?? drafts.flatMap((op) => (op.type === "add" ? [op.object.id] : []));

    if (opId !== null && adds.length > 0) {
      this.selection.placed(adds);
    }

    return opId;
  }

  // Announces why a gesture was refused before it came to any op; while edits are paused the paused notice shows
  // instead ([SYNC-15d]).
  refuse(code: string): void {
    this.sync.refuse(this.sync.editsPaused ? EDITS_PAUSED : code);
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
  // not yet issued is cancelled instead, sending nothing, which is no edit and so goes ahead while the rest is refused
  // ([UI-5h], [UI-5s]). Such an add held by a deleted room or hex is cancelled as the delete is sent, as the delete
  // would take the image ([ROOM-6c], [UI-5q]).
  deleteSelection(): void {
    const selected = this.selection.ids.filter((id) => !this.pendingDeletes.has(id));
    const cancelled = selected.filter((id) => this.images.isPlaceholder(id));
    const ids = selected.filter((id) => !cancelled.includes(id));
    const held = this.imageAddsHeldBy(ids);

    for (const id of cancelled) {
      this.images.cancel(id);
    }

    if (this.send(ids.map((id) => ({ type: "delete", id }))) === null) {
      return;
    }

    for (const id of held) {
      this.images.cancel(id);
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

    this.send(
      paste.objects.map((object) => ({ type: "add", object })),
      { select: paste.selection },
    );
  }

  // The image adds whose op is not yet issued that a room or hex among `ids` holds.
  private imageAddsHeldBy(ids: readonly string[]): string[] {
    const shown = this.board.shown;
    const deletesChildren = (id: string): boolean => ids.includes(id) && isFilledContainer(shown.get(id)?.kind);

    return [...shown.values()].filter((object) => deletesChildren(object.parent) && this.images.isPlaceholder(object.id)).map((object) => object.id);
  }

  // Whether edits are paused for an action of `ops`, announcing the refusal when they are.
  private refusedWhilePaused(ops: readonly ObjectOpDraft[]): boolean {
    if (ops.length === 0 || !this.sync.editsPaused) {
      return false;
    }

    this.sync.refuse(EDITS_PAUSED);

    return true;
  }

  // Sends the rest, then gives each image add its update as part of that op: the op's id, or null when there was none.
  private issue(drafts: readonly ObjectOpDraft[], imageAddEdits: readonly UpdateOpDraft[]): string | null {
    const opId = drafts.length > 0 ? this.sync.submitAction(drafts) : null;

    for (const { id, patch } of imageAddEdits) {
      this.images.edit(id, patch, opId);
    }

    return opId;
  }
}

// The preview that shows the ops of an action until its op settles.
function previewOf(ops: readonly ObjectOpDraft[]): Preview {
  const preview = createPreview();

  for (const op of ops) {
    if (op.type === "add") {
      preview.adds.set(op.object.id, op.object);
    } else if (op.type === "update") {
      preview.patches.set(op.id, op.patch);
    }
  }

  return preview;
}
