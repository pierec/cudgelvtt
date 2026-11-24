import { beforeEach, describe, expect, it } from "vitest";

import { appliedOps } from "../src/domain/batch";
import { createPreview, newImage } from "../src/domain/model";
import type { ObjectOpDraft } from "../src/domain/wire";
import { Board } from "../src/state/board.svelte";
import { Edits } from "../src/state/edits";
import { Selection } from "../src/state/selection.svelte";
import { EDITS_PAUSED } from "../src/state/sync.svelte";
import { note, opEvent, room } from "./domain-fixtures";
import { fakeSync } from "./state-fake-sync";
import type { FakeSync } from "./state-fake-sync";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

const types = (ops: readonly ObjectOpDraft[]): string[] => ops.map((op) => op.type);

describe("the edits", () => {
  let sync: FakeSync;
  let board: Board;
  let selection: Selection;
  let edits: Edits;

  beforeEach(() => {
    sync = fakeSync();
    board = new Board(sync, textMeasure);
    selection = new Selection();
    edits = new Edits({ chamberPath: "/c/crypt", sync, board, selection, grid: () => 20 });
    sync.snapshotOf(room("r", 0, 0, 40, 40), room("s", 100, 0, 40, 40), note("n", 0, 100));
  });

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
    edits.commitSize("gone", "w", 10);

    expect(sync.actions).toEqual([]);
  });

  it("commits a size in one action", () => {
    edits.commitSize("r", "w", 80);

    expect(sync.actions.map(({ ops }) => ops)).toMatchObject([[{ type: "update", id: "r", patch: { w: 80 } }]]);
    expect(board.shown.get("r")?.w).toBe(80);
  });

  it("places an object in one action, shown and selected once echoed", () => {
    const placed = room("p", 200, 0, 40, 40);

    edits.place(placed);

    expect(sync.actions.map(({ ops }) => types(ops))).toEqual([["add"]]);
    expect(board.shown.has("p")).toBe(true);

    selection.selectEchoed(appliedOps(opEvent(2, { op_id: sync.actions[0]!.opId, type: "add", object: placed }, [], "me")));
    expect(selection.ids).toEqual(["p"]);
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

  it("pastes a copy in one action, selecting the pasted objects once echoed", () => {
    selection.select(["r"]);
    const clipping = edits.copySelection()!;

    edits.paste(clipping, "/c/elsewhere", { x: 300, y: 300 });

    expect(sync.actions.map(({ ops }) => types(ops))).toEqual([["add"]]);
    const added = sync.actions[0]!.ops[0]!;
    selection.selectEchoed(appliedOps(opEvent(2, { ...added, op_id: sync.actions[0]!.opId } as never, [], "me")));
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

  it("duplicates the selection in one action", () => {
    selection.select(["r", "s"]);

    edits.duplicateSelection();

    expect(sync.actions.map(({ ops }) => types(ops))).toEqual([["add", "add"]]);
  });

  it("sends a gesture's ops in one action, its preview kept until the op settles", () => {
    const preview = createPreview();
    preview.patches.set("r", { x: 50 });
    board.holdPreview(preview);

    const opId = edits.submitGesture([{ type: "update", id: "r", kind: "room", patch: { x: 50 } }], preview);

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

    const opId = edits.submitGesture([], preview);

    expect(opId).toBeNull();
    expect(sync.actions).toEqual([]);
    expect(board.shown.get("r")?.x).toBe(0);
  });

  it("selects a gesture's adds once echoed", () => {
    const drawn = room("d", 300, 0, 40, 40);

    const opId = edits.submitGesture([{ type: "add", object: drawn }], null);

    selection.selectEchoed(appliedOps(opEvent(2, { op_id: opId!, type: "add", object: drawn }, [], "me")));
    expect(selection.ids).toEqual(["d"]);
  });

  it("selects an echoed placement under the adding action begun before it", () => {
    const placed = room("p", 200, 0, 40, 40);
    const action = selection.beginAdding();
    selection.select(["r"]);

    edits.submit([{ type: "add", object: placed }], action);

    selection.selectEchoed(appliedOps(opEvent(2, { op_id: sync.actions[0]!.opId, type: "add", object: placed }, [], "me")));
    expect(selection.ids).toEqual(["r"]);
  });

  it("supersedes no placement with an action of updates only", () => {
    const placed = room("p", 200, 0, 40, 40);
    edits.place(placed);

    edits.patch(sync.model.objects.get("r")!, { x: 10 });

    selection.selectEchoed(appliedOps(opEvent(2, { op_id: sync.actions[0]!.opId, type: "add", object: placed }, [], "me")));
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

      const opId = edits.submitGesture([{ type: "update", id: "r", kind: "room", patch: { x: 50 } }], preview);

      expect(opId).toBeNull();
      expect(sync.actions).toEqual([]);
      expect(sync.refusals).toEqual([EDITS_PAUSED]);
      expect(board.shown.get("r")?.x).toBe(0);
    });

    it("shows no preview of a refused placement", () => {
      edits.place(room("p", 300, 0, 40, 40));

      expect(board.shown.has("p")).toBe(false);
    });

    it("records no delete in flight, so the selection is deleted once edits resume", () => {
      selection.select(["r"]);
      edits.deleteSelection();
      sync.editsPaused = false;

      edits.deleteSelection();

      expect(sync.actions.map(({ ops }) => ops)).toEqual([[{ type: "delete", id: "r" }]]);
    });

    it("selects nothing later for a refused paste or gesture", () => {
      selection.select(["r"]);
      const clipping = edits.copySelection()!;
      const drawn = room("d", 300, 0, 40, 40);
      edits.paste(clipping, "/c/crypt", { x: 300, y: 300 });
      edits.submitGesture([{ type: "add", object: drawn }], null);
      selection.select([]);

      selection.selectEchoed(appliedOps(opEvent(2, { op_id: "other", type: "add", object: drawn }, [], "me")));

      expect(selection.ids).toEqual([]);
    });

    it("supersedes no earlier placement with a refused one", () => {
      sync.editsPaused = false;
      const placed = room("p", 200, 0, 40, 40);
      edits.place(placed);
      sync.editsPaused = true;

      edits.place(room("q", 300, 0, 40, 40));

      selection.selectEchoed(appliedOps(opEvent(2, { op_id: sync.actions[0]!.opId, type: "add", object: placed }, [], "me")));
      expect(selection.ids).toEqual(["p"]);
    });
  });
});
