// The objects this seat has selected, and the ones this seat added that it selects once their `add` is echoed.
// Only the member's own selecting counts as changing the selection; selecting an echo and dropping what the board no
// longer shows do not ([UI-75d]).

import type { Applied } from "../domain/batch";
import { sentOps } from "../domain/batch";
import type { Objects } from "../domain/geometry";
import { SelectionOnEcho } from "../domain/selection-on-echo";
import type { AddingAction } from "../domain/selection-on-echo";
import type { SubmittedOp } from "../domain/wire";
import { createSignal } from "./signal";
import type { Listenable } from "./signal";

export interface SelectionChanged {
  ids: readonly string[];
}

export class Selection {
  #ids = $state.raw<string[]>([]);

  private readonly changes = createSignal<SelectionChanged>();
  private readonly onEcho = new SelectionOnEcho();

  readonly changed: Listenable<SelectionChanged> = this.changes;

  get ids(): readonly string[] {
    return this.#ids;
  }

  // The member selects: every selection announces itself, even of the ids already selected.
  select(ids: readonly string[]): void {
    this.onEcho.memberChanged();
    this.replace(ids);
  }

  // Adds the object to the selection, or removes it when it is already selected ([UI-7d]).
  toggle(id: string): void {
    this.select(this.ids.includes(id) ? this.ids.filter((selected) => selected !== id) : [...this.ids, id]);
  }

  clear(): void {
    this.select([]);
  }

  // An adding action begins, at the member's gesture ([UI-75c]).
  beginAdding(): AddingAction {
    return this.onEcho.begin();
  }

  // The adding action was sent; `ids` are its adds to select on echo.
  expectOnEcho(action: AddingAction, ids: Iterable<string>): void {
    this.onEcho.sent(action, ids);
  }

  // Selects, as the only selection, this seat's own adds that `applied` echoes, unless the member changed the
  // selection or made a newer adding action since ([UI-75], [UI-75b]).
  selectEchoed(applied: readonly Applied[]): void {
    const echoed = this.onEcho.echoed(applied.flatMap(({ op }) => (op.type === "add" ? [op.object.id] : [])));

    if (echoed.length > 0) {
      this.replace(echoed);
    }
  }

  // A settled op's adds are no longer awaited, so one refused or never sent selects nothing later.
  forget(op: SubmittedOp): void {
    this.onEcho.forget(sentOps(op).flatMap((sent) => (sent.type === "add" ? [sent.object.id] : [])));
  }

  // Announces only what it drops.
  prune(shown: Objects): void {
    if (this.ids.some((id) => !shown.has(id))) {
      this.replace(this.ids.filter((id) => shown.has(id)));
    }
  }

  private replace(ids: readonly string[]): void {
    this.#ids = [...ids];
    this.changes.emit({ ids: this.ids });
  }
}
