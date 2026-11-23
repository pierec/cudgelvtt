// The note page's edit: the note whose text field has the focus, the text being typed, and the request that a note's
// field take the focus once its page shows.

import type { Objects } from "../domain/geometry";
import type { NoteObject } from "../domain/wire";

// The note whose text field has the focus, its text when the edit began, and where the caret starts.
export interface NoteEdit {
  id: string;
  original: string;
  caret?: number;
}

export interface NoteEditorPort {
  // The note the board shows under `id`, if it shows one.
  note(id: string): NoteObject | undefined;
  commitText(id: string, text: string): void;
}

function isOnly(ids: readonly string[], id: string): boolean {
  return ids.length === 1 && ids[0] === id;
}

export class NoteEditor {
  #edit = $state.raw<NoteEdit | null>(null);
  // The note whose text field is to take the focus once its page shows ([UI-24b], [UI-42c]).
  #pending = $state<string | null>(null);

  text = $state("");

  private readonly port: NoteEditorPort;

  constructor(port: NoteEditorPort) {
    this.port = port;
  }

  get edit(): NoteEdit | null {
    return this.#edit;
  }

  get pending(): string | null {
    return this.#pending;
  }

  // Opens note `id`'s page, asking its text field for the focus with the caret at `caret` when one is given
  // ([UI-24b], [UI-42c], [UI-46h]).
  request(id: string, caret?: number): void {
    if (!this.port.note(id)) {
      return;
    }

    if (this.#edit?.id === id) {
      this.#edit = { ...this.#edit, caret };
    } else {
      this.open(id, caret);
    }

    this.#pending = id;
  }

  // Drops the request that a note's text field take the focus.
  cancelRequest(): void {
    this.#pending = null;
  }

  // The note's text field took the focus the request asked for.
  took(id: string): void {
    if (this.#pending === id) {
      this.#pending = null;
    }
  }

  // The note's text field took the focus: its edit begins from the note's current text ([UI-42b]).
  begin(id: string): void {
    this.open(id, undefined);
  }

  // Ends the edit; one that changed the text is committed with the field's text, which wins over other members'
  // changes made meanwhile ([UI-4b], [UI-4d], [UI-42e]); one whose note is gone is dropped ([UI-42g]).
  finish(): void {
    const edit = this.#edit;
    if (!edit) {
      return;
    }

    const text = this.text;
    this.#edit = null;

    if (this.port.note(edit.id) && text !== edit.original) {
      this.port.commitText(edit.id, text);
    }
  }

  finishUnlessOnly(ids: readonly string[]): void {
    if (this.#edit && !isOnly(ids, this.#edit.id)) {
      this.finish();
    }
  }

  // Drops the request when `ids` selects something other than the requested note alone; an empty `ids` keeps it.
  cancelRequestUnlessFor(ids: readonly string[]): void {
    if (this.#pending !== null && ids.length > 0 && !isOnly(ids, this.#pending)) {
      this.cancelRequest();
    }
  }

  // Ends the edit, sending nothing, when `shown` no longer holds its note.
  dropIfGone(shown: Objects): void {
    if (this.#edit && !shown.has(this.#edit.id)) {
      this.#edit = null;
    }
  }

  private open(id: string, caret: number | undefined): void {
    const note = this.port.note(id);
    if (!note || this.#edit?.id === id) {
      return;
    }

    this.finish();

    const text = String(note.props?.text ?? "");
    this.text = text;
    this.#edit = { id, original: text, caret };
  }
}
