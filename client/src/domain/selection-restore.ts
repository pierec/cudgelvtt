// The selection a placing action replaced, held until its adds go away or the member selects again ([UI-24n]).
// An action begun before its objects are sent, as an image's is at its drop, is marked with an `AddingAction`.

export type AddingAction = number;

export class SelectionRestore {
  private readonly byAdd = new Map<string, readonly string[]>();

  placed(adds: readonly string[], replaced: readonly string[]): void {
    this.byAdd.clear();

    for (const id of adds) {
      this.byAdd.set(id, replaced);
    }
  }

  memberChanged(): void {
    this.byAdd.clear();
  }

  // The adds of an op that stopped pending restore what its action replaced only when it never applied. An echoed
  // add keeps its restore: it may still be undone, deleted or removed later ([UI-24n]).
  settled(adds: Iterable<string>, applied: boolean): readonly string[] | null {
    return applied ? null : this.take(adds);
  }

  // Adds the board no longer shows were undone, deleted or removed.
  dropped(adds: Iterable<string>): readonly string[] | null {
    return this.take(adds);
  }

  private take(adds: Iterable<string>): readonly string[] | null {
    let replaced: readonly string[] | null = null;

    for (const id of adds) {
      const previous = this.byAdd.get(id);
      if (previous === undefined) {
        continue;
      }

      this.byAdd.delete(id);

      if (replaced === null) {
        replaced = previous;
        this.byAdd.clear();
      }
    }

    return replaced;
  }
}
