// The member's commands on objects, each sent as one action: one op and one undo step ([SYNC-12], [UNDO-3]).

import { sentOps } from "../domain/batch";
import { copyOf, holdsImage, pasted } from "../domain/clipboard";
import type { Clipping } from "../domain/clipboard";
import { changedProps, createPreview } from "../domain/model";
import type { Preview } from "../domain/model";
import type { AddingAction } from "../domain/selection-on-echo";
import { newId } from "../domain/sync";
import type { BoardObject, NewObject, ObjectOpDraft, ObjectPatch, Point, Props } from "../domain/wire";
import { updateOf } from "../domain/wire";
import type { Board } from "./board.svelte";
import { reorderedZ } from "./reorder";
import { selectedObjects } from "./selected";
import type { Selection } from "./selection.svelte";
import type { Unsubscribe } from "./signal";
import type { Sync } from "./sync.svelte";

// An object and the patch a change gives it.
export interface Patching {
  object: BoardObject;
  patch: ObjectPatch;
}

// What the edits need of `Sync`: sending an action, reporting a refusal, and hearing that an op settled.
export type EditsSync = Pick<Sync, "submitAction" | "refuse" | "settled">;

// What the edits need of the board: what it shows, and showing an op's effect until it settles.
export type EditsBoard = Pick<Board, "shown" | "addPreview" | "releasePreview">;

export interface EditsPieces {
  chamberPath: string;
  sync: EditsSync;
  board: EditsBoard;
  selection: Selection;
  // The grid period what this member places now snaps to ([UI-8b]).
  grid: () => number;
}

export class Edits {
  private readonly chamberPath: string;
  private readonly sync: EditsSync;
  private readonly board: EditsBoard;
  private readonly selection: Selection;
  private readonly grid: () => number;
  // The objects with a delete in flight, which a second delete leaves alone.
  private readonly pendingDeletes = new Set<string>();
  private readonly unsubscribe: Unsubscribe;

  constructor({ chamberPath, sync, board, selection, grid }: EditsPieces) {
    this.chamberPath = chamberPath;
    this.sync = sync;
    this.board = board;
    this.selection = selection;
    this.grid = grid;

    this.unsubscribe = sync.settled.on(({ op }) => {
      for (const sent of sentOps(op)) {
        if (sent.type === "delete") {
          this.pendingDeletes.delete(sent.id);
        }
      }
    });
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
    this.submit(changes.map(({ object, patch }) => updateOf(object, patch)));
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

  // Adds `object`, shown where it lands until its `add` is echoed or refused, and selected on echo.
  place(object: NewObject): void {
    this.submit([{ type: "add", object }]);
  }

  // Sends adds and updates as one action, each shown until the op is echoed or refused, the adds selected on echo.
  // An adding action begun earlier, at a drop before its upload, is given as `action` ([UI-75c]).
  submit(ops: readonly ObjectOpDraft[], action?: AddingAction): void {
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
      return;
    }

    this.expectAddsOnEcho(ops, action);
    this.board.addPreview(preview, opId);
  }

  // Brings the selection above everything else, or sends it below, with a `z` patch per object in one action
  // ([OBJ-4d], [SYNC-12]).
  reorderSelection(toFront: boolean): void {
    const shown = this.board.shown;
    const selected = selectedObjects(shown, this.selection.ids);
    const reordered = reorderedZ(selected, [...shown.values()], toFront);

    this.patches(reordered.map(({ id, z }) => ({ object: selected.find((object) => object.id === id)!, patch: { z } })));
  }

  // Deletes the selection with one `delete` per object, in one action ([UI-7b], [SYNC-12]).
  deleteSelection(): void {
    const ids = this.selection.ids.filter((selected) => !this.pendingDeletes.has(selected));
    if (this.sync.submitAction(ids.map((id) => ({ type: "delete", id }))) === null) {
      return;
    }

    for (const id of ids) {
      this.pendingDeletes.add(id);
    }
  }

  // The selected objects as a copy; with nothing selected there is none and the clipboard stays ([UI-34], [UI-34c]).
  copySelection(): Clipping | null {
    return copyOf(this.selection.ids, this.board.shown);
  }

  // Duplicates the selection as a paste with no pointer: one grid step right and down, one undo step, and the
  // duplicates selected on echo ([UI-48], [UI-48c] to [UI-48f]). The copy comes from the model, never the system
  // clipboard ([UI-48b]).
  duplicateSelection(): void {
    const clipping = this.copySelection();
    if (clipping) {
      this.paste(clipping, this.chamberPath, null);
    }
  }

  // Adds a copy made in chamber `from` as new objects, one undo step selecting the pasted objects ([UI-34h],
  // [UI-34k]); a copy holding an image is refused in any other chamber, whose images it cannot reach ([UI-34n]). An
  // adding action begun earlier, at an image's keypress before its upload, is given as `action` ([UI-75c]).
  paste(clipping: Clipping, from: string, at: Point | null, action?: AddingAction): void {
    if (from !== this.chamberPath && holdsImage(clipping)) {
      this.sync.refuse("image_from_another_chamber");
      return;
    }

    const paste = pasted(clipping, at, this.board.shown, this.grid(), newId);
    if (this.sync.submitAction(paste.objects.map((object) => ({ type: "add", object }))) !== null) {
      this.selection.expectOnEcho(action ?? this.selection.beginAdding(), paste.selection);
    }
  }

  // Sends what a gesture came to as one action, its adds selected on echo, and releases the gesture's preview to
  // stay until that op settles ([SYNC-8], [SYNC-12], [SYNC-7b]); the op's id, or null when it sent nothing.
  submitGesture(drafts: readonly ObjectOpDraft[], preview: Preview | null): string | null {
    const opId = this.sync.submitAction(drafts);
    if (opId !== null) {
      this.expectAddsOnEcho(drafts);
    }

    if (preview) {
      this.board.releasePreview(preview, opId);
    }

    return opId;
  }

  // An action with no add is no adding action, so it supersedes none ([UI-75b]).
  private expectAddsOnEcho(ops: readonly ObjectOpDraft[], action?: AddingAction): void {
    const adds = ops.flatMap((op) => (op.type === "add" ? [op.object.id] : []));

    if (adds.length > 0) {
      this.selection.expectOnEcho(action ?? this.selection.beginAdding(), adds);
    }
  }
}
