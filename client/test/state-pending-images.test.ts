import { describe, expect, it } from "vitest";

import { droppedImageAdd } from "../src/domain/image-add";
import { Board } from "../src/state/board.svelte";
import { PendingImages } from "../src/state/pending-images.svelte";
import { Selection } from "../src/state/selection.svelte";
import { objectsOf, room } from "./domain-fixtures";
import { fakeSync } from "./state-fake-sync";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;
const add = () => droppedImageAdd("i", { width: 400, height: 200 }, { x: 150, y: 100 }, objectsOf(), 0);

function seated() {
  const sync = fakeSync();
  const board = new Board(sync, textMeasure);
  const images = new PendingImages(board, sync);
  const selection = new Selection();

  sync.snapshotOf(room("r", 0, 0, 40, 40));
  board.changed.on(({ shown }) => selection.prune(shown));

  return { sync, board, images, selection };
}

describe("a pending image add", () => {
  it("shows its placeholder and counts from the drop until it settles", () => {
    const { sync, board, images } = seated();

    images.begin(add());
    expect(board.shown.has("i")).toBe(true);
    expect(images.count).toBe(1);
    expect(images.ids).toEqual(["i"]);
    expect(images.isPlaceholder("i")).toBe(true);

    const opId = sync.submitAction([{ type: "add", object: add() }])!;
    images.issued("i", opId);
    expect(images.isPlaceholder("i")).toBe(false);
    expect(images.count).toBe(1);

    sync.settle(opId);
    expect(images.count).toBe(0);
  });

  it("moves the placeholder before issue without sending an op", () => {
    const { sync, board, images } = seated();
    images.begin(add());

    images.move("i", { ...add(), x: 170, y: 130 });

    expect(board.shown.get("i")).toMatchObject({ x: 170, y: 130 });
    expect(sync.actions).toEqual([]);
  });

  it("restores the selection replaced by the placeholder when the add fails", () => {
    const { board, images, selection } = seated();
    selection.select(["r"]);
    images.begin(add());
    selection.placed(["i"]);
    expect(selection.ids).toEqual(["i"]);

    images.end("i");
    expect(board.shown.has("i")).toBe(false);
    expect(selection.ids).toEqual(["r"]);
    expect(images.count).toBe(0);
  });

  it("keeps an echoed image shown after its placeholder and preview go", () => {
    const { sync, board, images, selection } = seated();
    images.begin(add());
    selection.placed(["i"]);
    const opId = sync.submitAction([{ type: "add", object: add() }])!;
    images.issued("i", opId);
    sync.apply({ seq: 2, client_id: "me", op: { op_id: opId, type: "add", object: board.shown.get("i") as never }, effects: [] });

    sync.settle(opId);

    expect(board.shown.has("i")).toBe(true);
    expect(selection.ids).toEqual(["i"]);
  });
});
