// Which of this seat's adding actions select their objects when their `add` is echoed: only the newest one sent, and
// only when the member has not changed the selection since it began ([UI-75], [UI-75b]). An action begins at the
// member's gesture, so an image's upload is part of it ([UI-75c]).

// An adding action, ordered among the others and among the member's selection changes.
export type AddingAction = number;

export class SelectionOnEcho {
  private clock = 0;
  private newestSent = 0;
  private memberChangedAt = 0;
  private readonly awaited = new Map<string, AddingAction>();

  begin(): AddingAction {
    this.clock += 1;

    return this.clock;
  }

  // The action was sent: its adds are awaited, and it supersedes every older action. One never sent supersedes
  // nothing.
  sent(action: AddingAction, ids: Iterable<string>): void {
    this.newestSent = Math.max(this.newestSent, action);

    for (const id of ids) {
      this.awaited.set(id, action);
    }
  }

  memberChanged(): void {
    this.clock += 1;
    this.memberChangedAt = this.clock;
  }

  // Of the echoed ids, those to select, in their order; every awaited one among them is no longer awaited.
  echoed(ids: readonly string[]): string[] {
    return ids.filter((id) => {
      const action = this.awaited.get(id);
      if (action === undefined) {
        return false;
      }

      this.awaited.delete(id);

      return this.selects(action);
    });
  }

  forget(ids: Iterable<string>): void {
    for (const id of ids) {
      this.awaited.delete(id);
    }
  }

  private selects(action: AddingAction): boolean {
    return action === this.newestSent && action > this.memberChangedAt;
  }
}
