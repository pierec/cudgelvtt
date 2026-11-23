import { describe, expect, it } from "vitest";

import type { NoteObject } from "../src/domain/wire";
import { NoteEditor } from "../src/state/note-editor.svelte";
import { note, objectsOf, room } from "./domain-fixtures";

function noteSaying(id: string, text: string): NoteObject {
  const object = note(id, 0, 0);

  return { ...object, props: { ...object.props, text } };
}

function editing(...objects: Parameters<typeof objectsOf>) {
  const shown = objectsOf(...objects);
  const commits: [string, string][] = [];
  const notes = new NoteEditor({
    note: (id) => {
      const object = shown.get(id);

      return object?.kind === "note" ? object : undefined;
    },
    commitText: (id, text) => void commits.push([id, text]),
  });

  return { notes, shown, commits };
}

describe("the note editor", () => {
  it("begins an edit from the note's current text", () => {
    const { notes } = editing(noteSaying("n", "HP 12"));

    notes.begin("n");

    expect(notes.edit).toEqual({ id: "n", original: "HP 12", caret: undefined });
    expect(notes.text).toBe("HP 12");
  });

  it("begins no edit of an object that is not a shown note", () => {
    const { notes } = editing(room("r", 0, 0, 10, 10));

    notes.begin("r");
    notes.begin("gone");

    expect(notes.edit).toBeNull();
  });

  it("keeps the edit open when its field takes the focus again", () => {
    const { notes } = editing(noteSaying("n", "HP 12"));
    notes.begin("n");
    notes.text = "HP 9";

    notes.begin("n");

    expect(notes.text).toBe("HP 9");
  });

  it("finishes the open edit before beginning another", () => {
    const { notes, commits } = editing(noteSaying("n", "a"), noteSaying("m", "b"));
    notes.begin("n");
    notes.text = "changed";

    notes.begin("m");

    expect(commits).toEqual([["n", "changed"]]);
    expect(notes.edit?.id).toBe("m");
    expect(notes.text).toBe("b");
  });

  it("requests the focus, beginning the edit with the caret", () => {
    const { notes } = editing(noteSaying("n", "HP 12"));

    notes.request("n", 3);
    notes.begin("n");

    expect(notes.pending).toBe("n");
    expect(notes.edit).toEqual({ id: "n", original: "HP 12", caret: 3 });
  });

  it("moves the caret of an edit already open", () => {
    const { notes } = editing(noteSaying("n", "HP 12"));
    notes.request("n", 3);
    notes.text = "HP 9";

    notes.request("n");

    expect(notes.edit).toEqual({ id: "n", original: "HP 12", caret: undefined });
    expect(notes.text).toBe("HP 9");
  });

  it("requests nothing for an object that is not a shown note", () => {
    const { notes } = editing(room("r", 0, 0, 10, 10));

    notes.request("r");

    expect(notes.pending).toBeNull();
    expect(notes.edit).toBeNull();
  });

  it("drops a cancelled request and keeps the edit", () => {
    const { notes } = editing(noteSaying("n", ""));
    notes.request("n");

    notes.cancelRequest();

    expect(notes.pending).toBeNull();
    expect(notes.edit?.id).toBe("n");
  });

  it("clears the request once the requested field took the focus", () => {
    const { notes } = editing(noteSaying("n", ""), noteSaying("m", ""));
    notes.request("n");

    notes.took("m");
    expect(notes.pending).toBe("n");

    notes.took("n");
    expect(notes.pending).toBeNull();
  });

  it("commits the field's text when it changed", () => {
    const { notes, commits } = editing(noteSaying("n", "a"));
    notes.begin("n");
    notes.text = "b";

    notes.finish();

    expect(commits).toEqual([["n", "b"]]);
    expect(notes.edit).toBeNull();
  });

  it("commits nothing when the text is unchanged", () => {
    const { notes, commits } = editing(noteSaying("n", "a"));
    notes.begin("n");

    notes.finish();

    expect(commits).toEqual([]);
    expect(notes.edit).toBeNull();
  });

  it("commits nothing for a note no longer shown", () => {
    const { notes, shown, commits } = editing(noteSaying("n", "a"));
    notes.begin("n");
    notes.text = "b";
    shown.delete("n");

    notes.finish();

    expect(commits).toEqual([]);
    expect(notes.edit).toBeNull();
  });

  it("does nothing when finishing with no edit", () => {
    const { notes, commits } = editing(noteSaying("n", "a"));

    notes.finish();

    expect(commits).toEqual([]);
  });

  it("ends the edit when the selection is not its note alone", () => {
    const { notes, commits } = editing(noteSaying("n", "a"), noteSaying("m", "b"));
    notes.begin("n");
    notes.text = "z";

    notes.finishUnlessOnly(["n"]);
    expect(notes.edit?.id).toBe("n");

    notes.finishUnlessOnly([]);
    expect(notes.edit).toBeNull();
    expect(commits).toEqual([["n", "z"]]);
  });

  it("keeps a request through an empty selection and drops it for another", () => {
    const { notes } = editing(noteSaying("n", ""), noteSaying("m", ""));
    notes.request("n");

    notes.cancelRequestUnlessFor([]);
    notes.cancelRequestUnlessFor(["n"]);
    expect(notes.pending).toBe("n");

    notes.cancelRequestUnlessFor(["n", "m"]);
    expect(notes.pending).toBeNull();
  });

  it("drops the edit of a note the board no longer shows, sending nothing", () => {
    const { notes, commits } = editing(noteSaying("n", "a"));
    notes.begin("n");
    notes.text = "b";

    notes.dropIfGone(objectsOf(noteSaying("n", "a")));
    expect(notes.edit?.id).toBe("n");

    notes.dropIfGone(new Map());
    expect(notes.edit).toBeNull();
    expect(commits).toEqual([]);
  });
});
