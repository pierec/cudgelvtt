// Note text committed while edits are paused: held, the last text per note, and drawn on its note until the resync
// snapshot applies, when it is committed, or dropped if its note is gone ([SYNC-15f], [SYNC-15g]).

import { changedProps, createPreview } from "../domain/model";
import type { Preview } from "../domain/model";
import type { Board } from "./board.svelte";
import type { Edits } from "./edits";
import type { Sync } from "./sync.svelte";

export interface HeldNotesPieces {
  sync: Pick<Sync, "editsPaused">;
  board: Pick<Board, "shown" | "keepPreview" | "dropPreview">;
  edits: Pick<Edits, "commitProps">;
}

interface HeldText {
  text: string;
  preview: Preview;
}

export class HeldNotes {
  private readonly sync: HeldNotesPieces["sync"];
  private readonly board: HeldNotesPieces["board"];
  private readonly edits: HeldNotesPieces["edits"];
  private readonly held = new Map<string, HeldText>();

  constructor({ sync, board, edits }: HeldNotesPieces) {
    this.sync = sync;
    this.board = board;
    this.edits = edits;
  }

  // Commits note `id`'s text, or holds it while edits are paused.
  commitText(id: string, text: string): void {
    if (!this.sync.editsPaused) {
      this.edits.commitProps(id, { text });
      return;
    }

    this.drop(id);

    const note = this.board.shown.get(id);
    if (!note) {
      return;
    }

    const preview = createPreview();
    preview.patches.set(id, { props: changedProps(note.props ?? {}, { text }) });
    this.held.set(id, { text, preview });
    this.board.keepPreview(preview);
  }

  // The notes whose text is held.
  ids(): string[] {
    return [...this.held.keys()];
  }

  // Edits resumed: each held text is committed over its note as the board now shows it, whose text it wins over
  // ([UI-42e]), and one whose note is gone sends nothing ([UI-42g]).
  release(): void {
    const held = [...this.held];
    for (const [id] of held) {
      this.drop(id);
    }

    for (const [id, { text }] of held) {
      if (this.board.shown.get(id)?.kind === "note") {
        this.edits.commitProps(id, { text });
      }
    }
  }

  private drop(id: string): void {
    const held = this.held.get(id);
    if (held) {
      this.held.delete(id);
      this.board.dropPreview(held.preview);
    }
  }
}
