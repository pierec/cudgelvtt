// The chamber name as typed: committed when valid and changed, and kept while edits are paused until it is sent or
// reverted ([SYNC-15h]). Each method that may leave the field wrong returns the name it should show instead.

import { cleanName } from "../domain/text-cleaning";
import type { Sync } from "./sync.svelte";

const MAX_CHAMBER_NAME_LENGTH = 120;

export class ChamberNameEdit {
  private readonly sync: Pick<Sync, "meta" | "submitMeta">;
  private kept = false;
  private changedSinceFocus = false;

  constructor(sync: Pick<Sync, "meta" | "submitMeta">) {
    this.sync = sync;
  }

  // Whether the field holds a name that was refused.
  keeps(): boolean {
    return this.kept;
  }

  focused(): void {
    this.changedSinceFocus = false;
  }

  changed(typed: string): string | null {
    this.changedSinceFocus = true;

    return this.commit(typed);
  }

  // A kept name left unchanged is committed again when the field is left, as edits may have resumed.
  left(typed: string): string | null {
    return this.kept && !this.changedSinceFocus ? this.commit(typed) : null;
  }

  revert(): string {
    this.kept = false;

    return this.sync.meta.name;
  }

  // An invalid or unchanged edit snaps back to the committed name.
  private commit(typed: string): string | null {
    const name = cleanName(typed).trim();

    if (name === "" || [...name].length > MAX_CHAMBER_NAME_LENGTH || name === this.sync.meta.name) {
      return this.revert();
    }

    this.kept = !this.sync.submitMeta({ name });

    return null;
  }
}
