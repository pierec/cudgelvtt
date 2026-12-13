import { beforeEach, describe, expect, it } from "vitest";

import { createPreview, newImage } from "../src/domain/model";
import type { BoardObject, NewObject, ObjectOpDraft, ObjectPatch } from "../src/domain/wire";
import { Board } from "../src/state/board.svelte";
import { Edits } from "../src/state/edits";
import { Selection } from "../src/state/selection.svelte";
import { EDITS_PAUSED } from "../src/state/sync.svelte";
import { frame, note, objectsOf, room } from "./domain-fixtures";
import { fakeSync } from "./state-fake-sync";
import type { FakeSync } from "./state-fake-sync";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

const types = (ops: readonly ObjectOpDraft[]): string[] => ops.map((op) => op.type);

// The image add "i" as its placeholder shows it.
const pending = (): BoardObject => ({ ...newImage("i", 0, 0, { file: "", natural_w: 10, natural_h: 10 }), z: 1 });

// Image adds whose ops are not yet issued, recording what the edits give them in order.
function fakeImageAdds(...placeholders: string[]) {
  const given: string[] = [];

  return {
    given,
    isPlaceholder: (id: string) => placeholders.includes(id),
    cancel: (id: string) => void given.push(`cancel ${id}`),
    edit: (id: string, patch: ObjectPatch, opId: string | null = null) => void given.push(`edit ${id} ${JSON.stringify(patch)}${opId === null ? "" : ` once ${opId}`}`),
  };
}

describe("the edits", () => {
  let sync: FakeSync;
  let board: Board;
  let selection: Selection;
  let images: ReturnType<typeof fakeImageAdds>;
  let edits: Edits;

  beforeEach(() => {
    sync = fakeSync();
    board = new Board(sync, textMeasure);
    selection = new Selection();
    images = fakeImageAdds("i");
    edits = new Edits({ chamberPath: "/c/crypt", sync, board, selection, images, grid: () => 20 });
    sync.snapshotOf(room("r", 0, 0, 40, 40), room("s", 100, 0, 40, 40), note("n", 0, 100));
  });

  // Sends the one add a placing tool's click comes to.
  function place(object: NewObject): void {
    edits.send([{ type: "add", object }]);
  }

  it("patches an object in one action, shown until its op settles", () => {
    edits.patch(board.shown.get("r")!, { x: 50 });

    expect(sync.actions).toHaveLength(1);
    expect(sync.actions[0]!.ops).toMatchObject([{ type: "update", id: "r", patch: { x: 50 } }]);
    expect(board.shown.get("r")?.x).toBe(50);

    board.settle(sync.actions[0]!.opId);
    expect(board.shown.get("r")?.x).toBe(0);
  });

  it("patches several objects in one action", () => {
    edits.patches([
      { object: board.shown.get("r")!, patch: { x: 50 } },
      { object: board.shown.get("s")!, patch: { y: 50 } },
    ]);

    expect(sync.actions).toHaveLength(1);
    expect(types(sync.actions[0]!.ops)).toEqual(["update", "update"]);
  });

  it("commits changed props of a shown object in one action", () => {
    edits.commitProps("n", { text: "hello" });

    expect(sync.actions.map(({ ops }) => ops)).toMatchObject([[{ type: "update", id: "n", patch: { props: { text: "hello" } } }]]);
  });

  it("commits nothing for an object the board does not show", () => {
    edits.commitProps("gone", { text: "hello" });

    expect(sync.actions).toEqual([]);
  });

  it("places an object in one action, shown and selected at the action", () => {
    const placed = room("p", 200, 0, 40, 40);

    place(placed);

    expect(sync.actions.map(({ ops }) => types(ops))).toEqual([["add"]]);
    expect(board.shown.has("p")).toBe(true);
    expect(selection.ids).toEqual(["p"]);
  });

  it("keeps the placement's selection until it vanishes", () => {
    selection.select(["r"]);

    place(room("p", 200, 0, 40, 40));
    expect(selection.ids).toEqual(["p"]);

    sync.settle(sync.actions[0]!.opId);
    expect(selection.ids).toEqual(["p"]);

    selection.prune(objectsOf(room("r", 0, 0, 40, 40)));
    expect(selection.ids).toEqual(["r"]);
  });

  it("takes a later placement's adds while an earlier op is unanswered", () => {
    place(room("p", 200, 0, 40, 40));
    place(room("q", 300, 0, 40, 40));

    expect(selection.ids).toEqual(["q"]);
  });

  it("reorders the selection in one action", () => {
    selection.select(["r", "s"]);

    edits.reorderSelection(true);

    expect(sync.actions).toHaveLength(1);
    expect(sync.actions[0]!.ops.every((op) => op.type === "update" && "z" in op.patch)).toBe(true);
  });

  it("deletes the selection in one action, one delete per object", () => {
    selection.select(["r", "s"]);

    edits.deleteSelection();

    expect(sync.actions.map(({ ops }) => ops)).toEqual([
      [
        { type: "delete", id: "r" },
        { type: "delete", id: "s" },
      ],
    ]);
  });

  it("never deletes an object twice while its delete is in flight", () => {
    selection.select(["r"]);
    edits.deleteSelection();
    selection.select(["r", "s"]);

    edits.deleteSelection();

    expect(sync.actions.map(({ ops }) => ops)).toEqual([[{ type: "delete", id: "r" }], [{ type: "delete", id: "s" }]]);
  });

  it("hears no settled delete once disposed", () => {
    selection.select(["r"]);
    edits.deleteSelection();
    edits.dispose();
    sync.settle(sync.actions[0]!.opId);

    edits.deleteSelection();

    expect(sync.actions).toHaveLength(1);
  });

  it("deletes an object again once its earlier delete settled", () => {
    selection.select(["r"]);
    edits.deleteSelection();
    sync.settle(sync.actions[0]!.opId);

    edits.deleteSelection();

    expect(sync.actions).toHaveLength(2);
  });

  it("copies nothing with nothing selected", () => {
    expect(edits.copySelection()).toBeNull();
  });

  it("pastes a copy in one action, shown and selected at the paste", () => {
    selection.select(["r"]);
    const clipping = edits.copySelection()!;

    edits.paste(clipping, "/c/elsewhere", { x: 300, y: 300 });

    expect(sync.actions.map(({ ops }) => types(ops))).toEqual([["add"]]);
    const added = sync.actions[0]!.ops[0]!;
    expect(added.type === "add" && board.shown.has(added.object.id)).toBe(true);
    expect(selection.ids).toEqual([added.type === "add" ? added.object.id : ""]);
  });

  it("refuses to paste an image copied in another chamber", () => {
    const image = newImage("i", 0, 0, { file: "a.png", natural_w: 10, natural_h: 10 });

    edits.paste({ objects: [image], center: { x: 5, y: 5 } }, "/c/elsewhere", null);

    expect(sync.refusals).toEqual(["image_from_another_chamber"]);
    expect(sync.actions).toEqual([]);
  });

  it("pastes an image copied in this chamber", () => {
    const image = newImage("i", 0, 0, { file: "a.png", natural_w: 10, natural_h: 10 });

    edits.paste({ objects: [image], center: { x: 5, y: 5 } }, "/c/crypt", null);

    expect(sync.refusals).toEqual([]);
    expect(sync.actions).toHaveLength(1);
  });

  it("duplicates the selection in one action, shown and selected at the duplicate", () => {
    selection.select(["r", "s"]);

    edits.duplicateSelection();

    expect(sync.actions.map(({ ops }) => types(ops))).toEqual([["add", "add"]]);
    const added = sync.actions[0]!.ops.flatMap((op) => (op.type === "add" ? [op.object.id] : []));
    expect(added.every((id) => board.shown.has(id))).toBe(true);
    expect(selection.ids).toEqual(added);
  });

  it("sends a gesture's ops in one action, its preview kept until the op settles", () => {
    const preview = createPreview();
    preview.patches.set("r", { x: 50 });
    board.holdPreview(preview);

    const opId = edits.send([{ type: "update", id: "r", kind: "room", patch: { x: 50 } }], { preview });

    expect(opId).toBe(sync.actions[0]!.opId);
    expect(sync.actions).toHaveLength(1);
    expect(board.shown.get("r")?.x).toBe(50);

    board.settle(opId!);
    expect(board.shown.get("r")?.x).toBe(0);
  });

  it("sends nothing for a gesture with no ops and drops its preview", () => {
    const preview = createPreview();
    preview.patches.set("r", { x: 50 });
    board.holdPreview(preview);
    board.refresh();

    const opId = edits.send([], { preview });

    expect(opId).toBeNull();
    expect(sync.actions).toEqual([]);
    expect(sync.refusals).toEqual([]);
    expect(board.shown.get("r")?.x).toBe(0);
  });

  it("selects a gesture's adds at the gesture's end", () => {
    const drawn = room("d", 300, 0, 40, 40);

    edits.send([{ type: "add", object: drawn }]);

    expect(selection.ids).toEqual(["d"]);
  });

  it("leaves the selection alone for an add that takes none of it", () => {
    const placed = room("p", 200, 0, 40, 40);
    selection.select(["r"]);

    edits.send([{ type: "add", object: placed }], { select: [] });

    expect(selection.ids).toEqual(["r"]);
  });

  it("sends the rest of the action, giving an image add its update once that action applies", () => {
    const opId = edits.send([
      { type: "update", id: "r", kind: "room", patch: { x: 10 } },
      { type: "update", id: "i", kind: "image", patch: { parent: "r", x: 5, y: 5 } },
    ]);

    expect(images.given).toEqual([`edit i ${JSON.stringify({ parent: "r", x: 5, y: 5 })} once ${opId}`]);
    expect(sync.actions.map(({ ops }) => ops)).toEqual([[{ type: "update", id: "r", kind: "room", patch: { x: 10 } }]]);
    expect(opId).toBe(sync.actions[0]!.opId);
  });

  it("sends nothing for an action that only changes an image add, giving the add its patch", () => {
    edits.patch(pending(), { z: 5 });

    expect(images.given).toEqual([`edit i ${JSON.stringify({ z: 5 })}`]);
    expect(sync.actions).toEqual([]);
    expect(sync.refusals).toEqual([]);
  });

  it("cancels an image add the selection holds, deleting the rest in one action", () => {
    selection.select(["r", "i"]);

    edits.deleteSelection();

    expect(images.given).toEqual(["cancel i"]);
    expect(sync.actions.map(({ ops }) => ops)).toEqual([[{ type: "delete", id: "r" }]]);
  });

  // Shows image adds `i` in room "r" and `j` in frame "f", whose ops are not yet issued.
  function holdImageAdds(): void {
    sync.snapshotOf(room("r", 0, 0, 40, 40), frame("f", 100, 0, 100, 100));
    const placeholders = createPreview();
    placeholders.adds.set("i", { ...pending(), parent: "r" }).set("j", { ...pending(), id: "j", parent: "f" });
    board.keepPreview(placeholders);
    images = fakeImageAdds("i", "j");
    edits = new Edits({ chamberPath: "/c/crypt", sync, board, selection, images, grid: () => 20 });
    selection.select(["r", "f"]);
  }

  it("cancels an image add held by a deleted room as the delete is sent, leaving one held by a deleted frame", () => {
    holdImageAdds();

    edits.deleteSelection();

    expect(sync.actions.map(({ ops }) => ops)).toEqual([[{ type: "delete", id: "r" }, { type: "delete", id: "f" }]]);
    expect(images.given).toEqual(["cancel i"]);
  });

  it("leaves the selection alone for an action of updates only", () => {
    const placed = room("p", 200, 0, 40, 40);
    place(placed);

    edits.patch(sync.model.objects.get("r")!, { x: 10 });

    expect(selection.ids).toEqual(["p"]);
  });

  describe("while edits are paused", () => {
    beforeEach(() => {
      sync.editsPaused = true;
    });

    it("discards a gesture's preview at release, sending nothing", () => {
      const preview = createPreview();
      preview.patches.set("r", { x: 50 });
      board.holdPreview(preview);
      board.refresh();

      const opId = edits.send([{ type: "update", id: "r", kind: "room", patch: { x: 50 } }], { preview });

      expect(opId).toBeNull();
      expect(sync.actions).toEqual([]);
      expect(sync.refusals).toEqual([EDITS_PAUSED]);
      expect(board.shown.get("r")?.x).toBe(0);
    });

    it("refuses an action that changes an image add whole, giving the add nothing", () => {
      const preview = createPreview();
      preview.patches.set("r", { x: 50 });
      preview.patches.set("i", { x: 5 });
      board.holdPreview(preview);
      board.refresh();

      const opId = edits.send(
        [
          { type: "update", id: "r", kind: "room", patch: { x: 50 } },
          { type: "update", id: "i", kind: "image", patch: { x: 5 } },
        ],
        { preview },
      );

      expect(opId).toBeNull();
      expect(images.given).toEqual([]);
      expect(sync.refusals).toEqual([EDITS_PAUSED]);
      expect(board.shown.get("r")?.x).toBe(0);
    });

    it("refuses an action that only changes an image add", () => {
      const image = pending();

      edits.patch(image, { props: { ...image.props, label: "Crypt" } });

      expect(images.given).toEqual([]);
      expect(sync.refusals).toEqual([EDITS_PAUSED]);
    });

    it("stays silent for an action that changes nothing", () => {
      expect(edits.send([])).toBeNull();
      expect(sync.refusals).toEqual([]);
    });

    it("cancels an image add the selection holds before refusing the rest of the delete", () => {
      selection.select(["r", "i"]);

      edits.deleteSelection();

      expect(images.given).toEqual(["cancel i"]);
      expect(sync.refusals).toEqual([EDITS_PAUSED]);
      expect(sync.actions).toEqual([]);
    });

    it("cancels an image add deleted alone without a notice", () => {
      selection.select(["i"]);

      edits.deleteSelection();

      expect(images.given).toEqual(["cancel i"]);
      expect(sync.refusals).toEqual([]);
    });

    it("shows and selects no refused placement", () => {
      selection.select(["r"]);

      place(room("p", 300, 0, 40, 40));

      expect(board.shown.has("p")).toBe(false);
      expect(selection.ids).toEqual(["r"]);
    });

    it("cancels no image add held by a room whose delete is refused", () => {
      holdImageAdds();
      sync.editsPaused = true;

      edits.deleteSelection();

      expect(sync.refusals).toEqual([EDITS_PAUSED]);
      expect(images.given).toEqual([]);
    });

    it("records no delete in flight, so the selection is deleted once edits resume", () => {
      selection.select(["r"]);
      edits.deleteSelection();
      sync.editsPaused = false;

      edits.deleteSelection();

      expect(sync.actions.map(({ ops }) => ops)).toEqual([[{ type: "delete", id: "r" }]]);
    });

    it("shows and selects neither a refused paste nor a refused gesture", () => {
      selection.select(["r"]);
      const clipping = edits.copySelection()!;
      const drawn = room("d", 300, 0, 40, 40);

      edits.paste(clipping, "/c/crypt", { x: 300, y: 300 });
      edits.send([{ type: "add", object: drawn }]);

      expect(selection.ids).toEqual(["r"]);
      expect([...board.shown.keys()]).toEqual(["r", "s", "n"]);
    });

    it("leaves an earlier placement's selection alone when a later one is refused", () => {
      sync.editsPaused = false;
      const placed = room("p", 200, 0, 40, 40);
      place(placed);
      sync.editsPaused = true;

      place(room("q", 300, 0, 40, 40));

      expect(selection.ids).toEqual(["p"]);
    });
  });
});
