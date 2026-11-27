// The objects this seat has selected. A placing action selects its adds at the action; answers and echoes never change
// it, and the selection it replaced returns if those adds go before the member selects again
// ([UI-24k], [UI-24l], [UI-24n]).

import { sentOps } from "../domain/batch";
import type { Objects } from "../domain/geometry";
import type { Outcome } from "../domain/history";
import type { AddingAction } from "../domain/selection-restore";
import { SelectionRestore } from "../domain/selection-restore";
import type { SubmittedOp } from "../domain/wire";
import { createEmitter } from "./emitter";
import type { Listenable } from "./emitter";

export interface SelectionChanged {
  ids: readonly string[];
}

export class Selection {
  #ids = $state.raw<string[]>([]);

  private readonly changes = createEmitter<SelectionChanged>();
  private readonly restore = new SelectionRestore();
  private actions = 0;

  readonly changed: Listenable<SelectionChanged> = this.changes;

  get ids(): readonly string[] {
    return this.#ids;
  }

  // The member selects: every selection announces itself, even of the ids already selected.
  select(ids: readonly string[]): void {
    this.restore.memberChanged();
    this.replace(ids);
  }

  // Adds the object to the selection, or removes it when it is already selected ([UI-7d]).
  toggle(id: string): void {
    this.select(this.ids.includes(id) ? this.ids.filter((selected) => selected !== id) : [...this.ids, id]);
  }

  clear(): void {
    this.select([]);
  }

  // Marks an adding action that begins before its objects can be sent, as an image's does at its drop.
  beginAdding(): AddingAction {
    this.actions += 1;

    return this.actions;
  }

  // A placing action takes the selection, keeping what it replaced for as long as its adds are selected.
  placed(ids: readonly string[]): void {
    this.restore.placed(ids, this.#ids);
    this.replace(ids);
  }

  // A settled op's adds no longer wait: a refused, unsent or skipped add restores what its action replaced.
  settle(op: SubmittedOp, outcome: Required<Outcome>): void {
    const applied = outcome.refusal === null && !outcome.unsent && !outcome.ignored;
    const adds = sentOps(op).flatMap((sent) => (sent.type === "add" ? [sent.object.id] : []));
    const restored = this.restore.settled(adds, applied);

    if (restored !== null) {
      this.replace(restored);
    }
  }

  // Announces only what it drops; a selected add that went away restores the earlier selection.
  prune(shown: Objects): void {
    const missing = this.ids.filter((id) => !shown.has(id));
    const restored = this.restore.dropped(missing);

    if (restored !== null) {
      this.replace(restored.filter((id) => shown.has(id)));
    } else if (missing.length > 0) {
      this.replace(this.ids.filter((id) => shown.has(id)));
    }
  }

  private replace(ids: readonly string[]): void {
    this.#ids = [...ids];
    this.changes.emit({ ids: this.ids });
  }
}
