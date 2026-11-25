import { beforeEach, describe, expect, it } from "vitest";

import type { NoteObject } from "../src/domain/wire";
import { Board } from "../src/state/board.svelte";
import { Edits } from "../src/state/edits";
import { HeldNotes } from "../src/state/held-notes";
import { PendingImages } from "../src/state/pending-images.svelte";
import { Selection } from "../src/state/selection.svelte";
import { note, room } from "./domain-fixtures";
import { fakeSync } from "./state-fake-sync";
import type { FakeSync } from "./state-fake-sync";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

describe("held note text", () => {
  let sync: FakeSync;
  let board: Board;
  let held: HeldNotes;

  beforeEach(() => {
    sync = fakeSync();
    board = new Board(sync, textMeasure);
    const edits = new Edits({ chamberPath: "/c/crypt", sync, board, selection: new Selection(), images: new PendingImages(board, sync), grid: () => 20 });
    held = new HeldNotes({ sync, board, edits });
    sync.snapshotOf(note("n", 0, 0), room("r", 100, 0, 40, 40));
  });

  const shownText = (id: string): unknown => (board.shown.get(id) as NoteObject | undefined)?.props.text;

  const sentTexts = (): unknown[] => sync.actions.flatMap(({ ops }) => ops.map((op) => (op.type === "update" ? (op.patch.props as { text?: string }).text : op.type)));

  it("commits note text at once while edits run", () => {
    held.commitText("n", "hidden door");

    expect(sentTexts()).toEqual(["hidden door"]);
  });

  it("holds the last text per note while edits are paused, drawn on the note and sending nothing", () => {
    sync.editsPaused = true;

    held.commitText("n", "hidden");
    held.commitText("n", "hidden door");

    expect(sync.actions).toEqual([]);
    expect(sync.refusals).toEqual([]);
    expect(shownText("n")).toBe("hidden door");
    expect((sync.model.objects.get("n") as NoteObject).props.text).toBe("");
  });

  it("keeps drawing held text over an op that changes the board", () => {
    sync.editsPaused = true;
    held.commitText("n", "hidden door");
    board.settle("unrelated");

    expect(shownText("n")).toBe("hidden door");
  });

  it("commits held text once released, over the note as the resync snapshot left it", () => {
    sync.editsPaused = true;
    held.commitText("n", "hidden door");
    sync.editsPaused = false;
    sync.snapshotOf(note("n", 0, 0, { props: { text: "theirs", color: "#aabbcc", size: 14, wrap: true } }));

    held.release();

    expect(sync.actions.map(({ ops }) => ops)).toEqual([[{ type: "update", id: "n", kind: "note", patch: { props: { text: "hidden door", color: "#aabbcc", size: 14, wrap: true } } }]]);
  });

  it("drops held text whose note is gone once released, sending nothing", () => {
    sync.editsPaused = true;
    held.commitText("n", "hidden door");
    sync.editsPaused = false;
    sync.snapshotOf(room("r", 100, 0, 40, 40));

    held.release();

    expect(sync.actions).toEqual([]);
    expect(board.shown.has("n")).toBe(false);
  });

  it("releases each held text once", () => {
    sync.editsPaused = true;
    held.commitText("n", "hidden door");
    sync.editsPaused = false;

    held.release();
    held.release();

    expect(sync.actions).toHaveLength(1);
  });
});
