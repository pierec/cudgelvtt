import { beforeEach, describe, expect, it } from "vitest";

import { createPreview } from "../src/domain/model";
import type { Preview } from "../src/domain/model";
import { screenToWorld } from "../src/domain/view";
import type { ObjectPatch } from "../src/domain/wire";
import { Board } from "../src/state/board.svelte";
import type { OpShown } from "../src/state/board.svelte";
import { opEvent, room } from "./domain-fixtures";
import { fakeSync } from "./state-fake-sync";
import type { FakeSync } from "./state-fake-sync";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

function patching(id: string, patch: ObjectPatch): Preview {
  const preview = createPreview();
  preview.patches.set(id, patch);

  return preview;
}

describe("the board", () => {
  let sync: FakeSync;
  let board: Board;
  let layouts: number;

  beforeEach(() => {
    sync = fakeSync();
    board = new Board(sync, textMeasure);
    sync.snapshotOf(room("r", 0, 0, 40, 40));
    layouts = 0;
    board.changed.on(() => void layouts++);
  });

  const shownX = (): number | undefined => board.shown.get("r")?.x;

  it("zooms by a factor around the middle of the canvas and lays out again", () => {
    const middle = screenToWorld(board.view, 400, 300);

    board.zoomByFactor({ width: 800, height: 600 }, 2);

    expect(board.view.zoom).toBe(2);
    expect(screenToWorld(board.view, 400, 300)).toEqual(middle);
    expect(layouts).toBe(1);
  });

  it("resets to full zoom around the middle of the canvas", () => {
    const size = { width: 800, height: 600 };
    const middle = screenToWorld(board.view, 400, 300);
    board.zoomByFactor(size, 2);

    board.resetZoom(size);

    expect(board.view.zoom).toBe(1);
    expect(screenToWorld(board.view, 400, 300)).toEqual(middle);
  });

  it("shows a snapshot laid out, then resets", () => {
    const heard: string[] = [];
    board.changed.on(({ shown }) => void heard.push(`changed ${[...shown.keys()].join()}`));
    board.reset.on(() => void heard.push("reset"));

    sync.snapshotOf(room("q", 0, 0, 10, 10));

    expect(heard).toEqual(["changed q", "reset"]);
    expect(board.entryOf("q")).toBeDefined();
    expect(board.entryOf("r")).toBeUndefined();
  });

  it("keeps an added preview until its op settles", () => {
    board.addPreview(patching("r", { x: 50 }), "o1");
    expect(shownX()).toBe(50);

    board.settle("o2");
    expect(shownX()).toBe(50);

    board.settle("o1");
    expect(shownX()).toBe(0);
  });

  it("keeps a released gesture's preview until its op settles", () => {
    const preview = patching("r", { x: 50 });
    board.holdPreview(preview);

    board.releasePreview(preview, "o1");
    expect(shownX()).toBe(50);

    board.settle("o1");
    expect(shownX()).toBe(0);
  });

  it("drops a released gesture's preview at once when the gesture sent nothing", () => {
    const preview = patching("r", { x: 50 });
    board.holdPreview(preview);
    board.refresh();
    layouts = 0;

    board.releasePreview(preview, null);

    expect(shownX()).toBe(0);
    expect(layouts).toBe(1);
  });

  it("keeps the held preview while other ops settle", () => {
    board.holdPreview(patching("r", { y: 30 }));
    board.addPreview(patching("r", { x: 50 }), "o1");

    board.settle("o1");

    expect(board.shown.get("r")).toMatchObject({ x: 0, y: 30 });
  });

  it("lays out again only when a settled op drops a preview", () => {
    board.addPreview(patching("r", { x: 50 }), "o1");
    layouts = 0;

    board.settle("o2");
    expect(layouts).toBe(0);

    board.settle("o1");
    expect(layouts).toBe(1);
  });

  it("restates the held preview over the board laid out after an op, then lays out again", () => {
    const preview = createPreview();
    const seen: (number | undefined)[] = [];
    board.holdPreview(preview, () => {
      seen.push(shownX());
      preview.patches.set("r", { y: 7 });
    });

    sync.apply(opEvent(2, { op_id: "o", type: "update", id: "r", kind: "room", patch: { x: 100 } }));

    expect(seen).toEqual([100]);
    expect(board.shown.get("r")).toMatchObject({ x: 100, y: 7 });
    expect(layouts).toBe(2);
  });

  it("restates the held preview when a settled op drops another preview", () => {
    let restated = 0;
    board.holdPreview(createPreview(), () => void restated++);
    board.addPreview(patching("r", { x: 50 }), "o1");
    restated = 0;

    board.settle("o1");

    expect(restated).toBe(1);
  });

  it("shows an op with the render list from before it, once laid out after it", () => {
    const before = board.renderList;
    const shown: OpShown[] = [];
    const laidOut: unknown[] = [];
    board.opShown.on((op) => {
      shown.push(op);
      laidOut.push(board.entryOf("r"));
    });
    const event = opEvent(2, { op_id: "o", type: "update", id: "r", kind: "room", patch: { x: 100 } });

    sync.apply(event, true);

    expect(shown).toHaveLength(1);
    expect(shown[0]!.event).toBe(event);
    expect(shown[0]!.renderListBefore).toBe(before);
    expect(shown[0]!.own).toBe(true);
    expect(shown[0]!.before.get("r")?.x).toBe(0);
    expect(shown[0]!.after.get("r")?.x).toBe(100);
    expect(laidOut[0]).toEqual(board.entryOf("r"));
    expect(laidOut[0]).not.toEqual(before[0]);
  });

  it("leaves out a gesture's own preview from the board it reads", () => {
    const own = patching("r", { x: 50 });
    board.holdPreview(own);
    board.addPreview(patching("r", { y: 30 }), "o1");

    expect(board.boardWithout(own).get("r")).toMatchObject({ x: 0, y: 30 });
    expect(board.shown.get("r")).toMatchObject({ x: 50, y: 30 });
  });

  it("lays out again for a new zoom, never for a pan", () => {
    board.changeView((view) => {
      view.x += 10;
    });
    expect(layouts).toBe(0);
    expect(board.view.x).toBe(10);

    board.changeView((view) => {
      view.zoom *= 2;
    });
    expect(layouts).toBe(1);
  });

  it("keeps a point POI's dot the same size on screen at every zoom", () => {
    const radius = board.dotRadius();

    board.changeView((view) => {
      view.zoom *= 2;
    });

    expect(board.dotRadius()).toBeCloseTo(radius / 2);
  });

  it("follows the sync no more once disposed", () => {
    const heard: string[] = [];
    board.changed.on(() => void heard.push("changed"));
    board.opShown.on(() => void heard.push("opShown"));
    board.reset.on(() => void heard.push("reset"));

    board.dispose();
    sync.apply(opEvent(2, { op_id: "o", type: "update", id: "r", kind: "room", patch: { x: 100 } }));
    sync.snapshotOf(room("q", 0, 0, 10, 10));

    expect(heard).toEqual([]);
    expect(shownX()).toBe(0);
    expect(board.entryOf("q")).toBeUndefined();
  });
});
