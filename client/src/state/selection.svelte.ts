// The objects this seat has selected, and the ones this seat added that it selects once their `add` is echoed.

import type { Applied } from "../domain/batch";
import { sentOps } from "../domain/batch";
import type { Objects } from "../domain/geometry";
import type { SubmittedOp } from "../domain/wire";
import { createSignal } from "./signal";
import type { Listenable } from "./signal";

export interface SelectionChanged {
  ids: readonly string[];
}

export class Selection {
  #ids = $state.raw<string[]>([]);

  private readonly changes = createSignal<SelectionChanged>();
  private readonly onEcho = new Set<string>();

  readonly changed: Listenable<SelectionChanged> = this.changes;

  get ids(): readonly string[] {
    return this.#ids;
  }

  // Every selection announces itself, even of the ids already selected; `prune` announces only what it drops.
  select(ids: readonly string[]): void {
    this.#ids = [...ids];
    this.changes.emit({ ids: this.ids });
  }

  // Adds the object to the selection, or removes it when it is already selected ([UI-7d]).
  toggle(id: string): void {
    this.select(this.ids.includes(id) ? this.ids.filter((selected) => selected !== id) : [...this.ids, id]);
  }

  clear(): void {
    this.select([]);
  }

  expectOnEcho(ids: Iterable<string>): void {
    for (const id of ids) {
      this.onEcho.add(id);
    }
  }

  // This seat's own adds become the only selection when they are echoed ([UI-24b], [UI-34h], [UI-48e]).
  echoed(applied: readonly Applied[]): void {
    const echoed = applied.flatMap(({ op }) => (op.type === "add" && this.onEcho.delete(op.object.id) ? [op.object.id] : []));

    if (echoed.length > 0) {
      this.select(echoed);
    }
  }

  // A settled op's adds are no longer awaited, so one refused or never sent selects nothing later.
  forget(op: SubmittedOp): void {
    for (const sent of sentOps(op)) {
      if (sent.type === "add") {
        this.onEcho.delete(sent.object.id);
      }
    }
  }

  prune(shown: Objects): void {
    if (this.ids.some((id) => !shown.has(id))) {
      this.select(this.ids.filter((id) => shown.has(id)));
    }
  }
}
