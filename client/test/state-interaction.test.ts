import { beforeEach, describe, expect, it } from "vitest";

import { UPLOAD_UNANSWERED } from "../src/domain/sync";
import type { Upload } from "../src/domain/sync";
import type { BeckonTarget, Point } from "../src/domain/wire";
import { Board } from "../src/state/board.svelte";
import { Edits } from "../src/state/edits";
import { Interaction } from "../src/state/interaction.svelte";
import { PendingImages } from "../src/state/pending-images.svelte";
import { Selection } from "../src/state/selection.svelte";
import type { Modifiers, PointerAt } from "../src/tools/context";
import { room } from "./domain-fixtures";
import { fakeSync } from "./state-fake-sync";
import type { FakeSync } from "./state-fake-sync";
import { NO_MODIFIERS, SHIFT } from "./tools-fake-context";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

const pointer = (x: number, y: number): PointerAt => ({ world: { x, y }, client: { x: x * 4, y: y * 4 } });

describe("the interaction", () => {
  let sync: FakeSync;
  let board: Board;
  let selection: Selection;
  let images: PendingImages;
  let edits: Edits;
  let interaction: Interaction;
  let heard: string[];
  let beckoned: BeckonTarget[];
  let upload: Upload;

  beforeEach(() => {
    sync = fakeSync();
    board = new Board(sync, textMeasure);
    selection = new Selection();
    images = new PendingImages(board, sync);
    edits = new Edits({ chamberPath: "/c/crypt", sync, board, selection, images, grid: () => interaction.grid() });
    heard = [];
    beckoned = [];
    upload = { unreachable: true };
    interaction = new Interaction({
      chamberPath: "/c/crypt",
      sync: { model: sync.model, refuse: sync.refuse, upload: () => Promise.resolve(upload) },
      board,
      selection,
      edits,
      images,
      imageSize: async () => ({ width: 400, height: 200 }),
      beckon: (target) => void beckoned.push(target),
    });
    interaction.noteRequested.on(({ id }) => void heard.push(`request ${id}`));
    interaction.toolChanged.on(({ tool }) => void heard.push(`tool ${tool}`));
    interaction.pressed.on(() => void heard.push("pressed"));
    interaction.snapping = false;
    sync.snapshotOf(room("r", 0, 0, 40, 40));
  });

  function drag(from: Point, to: Point, mods: Modifiers = NO_MODIFIERS): void {
    interaction.press(pointer(from.x, from.y), 0, mods);
    interaction.move(pointer(to.x, to.y));
    interaction.release(pointer(to.x, to.y), mods);
  }

  function click(at: PointerAt, mods: Modifiers = NO_MODIFIERS): void {
    interaction.press(at, 0, mods);
    interaction.release(at, mods);
    interaction.click(at, mods);
  }

  const sentTypes = (): string[][] => sync.actions.map(({ ops }) => ops.map((op) => op.type));

  async function selectionAfterPlacingThen(gesture: () => void): Promise<readonly string[]> {
    edits.place(room("p", 200, 200, 40, 40));
    gesture();
    await Promise.resolve();

    return selection.ids;
  }

  it("keeps a placement's selection after a drag of the only selected object", async () => {
    selection.select(["r"]);

    expect(await selectionAfterPlacingThen(() => drag({ x: 200, y: 200 }, { x: 230, y: 230 }))).toEqual(["p"]);
  });

  it("keeps a placement's selection after a Shift marquee enclosing nothing", async () => {
    selection.select(["r"]);

    expect(await selectionAfterPlacingThen(() => drag({ x: 100, y: 100 }, { x: 150, y: 150 }, SHIFT))).toEqual(["p"]);
  });

  it("supersedes a placement's selection with a drag selecting another object", async () => {
    expect(await selectionAfterPlacingThen(() => drag({ x: 10, y: 10 }, { x: 30, y: 30 }))).toEqual(["r"]);
  });

  it("starts with the select tool", () => {
    expect(interaction.tool).toBe("select");
  });

  it("beckons the object clicked with the beckon tool, then returns to select", () => {
    sync.snapshotOf(room("r", 0, 0, 40, 40), room("s", 100, 100, 40, 40));
    selection.select(["r"]);
    interaction.selectTool("beckon");
    click(pointer(110, 110));

    expect(beckoned).toEqual([{ id: "s", x: 100, y: 100, w: 40, h: 40 }]);
    expect(interaction.tool).toBe("select");
    expect(selection.ids).toEqual(["r"]);
    expect(sync.actions).toEqual([]);
  });

  it("keeps the beckon tool while Shift is held", () => {
    interaction.selectTool("beckon");
    interaction.click(pointer(200, 120), SHIFT);

    expect(beckoned).toEqual([{ x: 200, y: 120, w: 0, h: 0 }]);
    expect(interaction.tool).toBe("beckon");
  });

  it("beckons nothing when the press becomes a drag", () => {
    interaction.selectTool("beckon");
    drag({ x: 100, y: 100 }, { x: 110, y: 100 });
    interaction.click(pointer(110, 100), NO_MODIFIERS);

    expect(beckoned).toEqual([]);
    expect(interaction.tool).toBe("beckon");
  });

  it("snaps to a grid square unless snapping is off", () => {
    expect(interaction.grid()).toBe(0);

    interaction.snapping = true;
    expect(interaction.grid()).toBe(10);
  });

  it("announces a press before the press starts its gesture", () => {
    board.changed.on(() => void heard.push("laid out"));

    drag({ x: 10, y: 10 }, { x: 20, y: 20 });

    expect(heard.slice(0, 2)).toEqual(["pressed", "laid out"]);
  });

  it("announces a tool change before it switches", () => {
    let toolWhenHeard = "";
    interaction.toolChanged.on(() => void (toolWhenHeard = interaction.tool));

    interaction.selectTool("room");

    expect(heard).toEqual(["tool room"]);
    expect(toolWhenHeard).toBe("select");
    expect(interaction.tool).toBe("room");
  });

  it("sends what a gesture came to as one action", () => {
    drag({ x: 10, y: 10 }, { x: 30, y: 10 });

    expect(sync.actions.map(({ ops }) => ops)).toMatchObject([[{ type: "update", id: "r", patch: { x: 20 } }]]);
    expect(board.shown.get("r")?.x).toBe(20);
  });

  it("follows no move until the pointer leaves where it was pressed", () => {
    interaction.press(pointer(10, 10), 0, NO_MODIFIERS);
    interaction.move(pointer(10, 10));
    interaction.click(pointer(10, 10), NO_MODIFIERS);

    expect(selection.ids).toEqual(["r"]);
  });

  it("keeps a press moved within the drag threshold a click, acting where it began", () => {
    interaction.press(pointer(10, 10), 0, NO_MODIFIERS);
    interaction.release(pointer(11, 11), NO_MODIFIERS);
    interaction.click(pointer(11, 11), NO_MODIFIERS);

    expect(sync.actions).toEqual([]);
    expect(selection.ids).toEqual(["r"]);
  });

  it("latches a press moved beyond the threshold into a drag that never turns back into a click", () => {
    interaction.press(pointer(10, 10), 0, NO_MODIFIERS);
    interaction.move(pointer(10, 40));
    interaction.move(pointer(11, 10));
    selection.clear();
    interaction.click(pointer(11, 10), NO_MODIFIERS);

    expect(selection.ids).toEqual([]);
  });

  it("leaves a click after a drag alone", () => {
    drag({ x: 100, y: 100 }, { x: 120, y: 120 });
    selection.clear();

    interaction.click(pointer(10, 10), NO_MODIFIERS);

    expect(selection.ids).toEqual([]);
  });

  it("clears on a completed plain Pan click away, but not on the selection or with Shift", () => {
    selection.select(["r"]);
    interaction.selectTool("pan");
    const before = board.view;

    click(pointer(10, 10));
    expect(selection.ids).toEqual(["r"]);
    click(pointer(100, 100), SHIFT);
    expect(selection.ids).toEqual(["r"]);

    const away = pointer(100, 100);
    interaction.press(away, 0, NO_MODIFIERS);
    expect(selection.ids).toEqual(["r"]);
    interaction.release(away, NO_MODIFIERS);
    interaction.abandon(); // Normal loss of pointer capture after release.
    interaction.click(away, NO_MODIFIERS);

    expect(selection.ids).toEqual([]);
    expect(interaction.tool).toBe("pan");
    expect(board.view).toEqual(before);
    expect(sync.actions).toEqual([]);
  });

  it("pans from the first pixel without clearing, even if the pointer returns to the press", () => {
    selection.select(["r"]);
    interaction.selectTool("pan");
    const away = pointer(100, 100);
    interaction.press(away, 0, NO_MODIFIERS);
    interaction.move(pointer(100.25, 100));

    expect(board.view.x).toBe(1);

    interaction.release(away, NO_MODIFIERS);
    interaction.click(away, NO_MODIFIERS);

    expect(board.view.x).toBe(0);
    expect(selection.ids).toEqual(["r"]);
  });

  it("does not clear on an abandoned Pan press or on a Space pan after Space is released", () => {
    selection.select(["r"]);
    interaction.selectTool("pan");
    const away = pointer(100, 100);

    interaction.press(away, 0, NO_MODIFIERS);
    interaction.abandon();
    interaction.click(away, NO_MODIFIERS);
    expect(selection.ids).toEqual(["r"]);

    interaction.press(away, 0, { shift: false, space: true });
    interaction.release(away, NO_MODIFIERS);
    interaction.click(away, NO_MODIFIERS);
    expect(selection.ids).toEqual(["r"]);
  });

  it.each(["line", "frame"] as const)("clears on a %s click away without placing or switching tools", (tool) => {
    selection.select(["r"]);
    interaction.selectTool(tool);

    click(pointer(100, 100), SHIFT);
    expect(selection.ids).toEqual(["r"]);
    click(pointer(100, 100));

    expect(selection.ids).toEqual([]);
    expect(interaction.tool).toBe(tool);
    expect(sync.actions).toEqual([]);
  });

  it.each(["room", "poi"] as const)("clears only on the first outside click of a %s polygon", (tool) => {
    selection.select(["r"]);
    interaction.selectTool(tool);
    interaction.setToolStyle(tool, { shape: "poly" });

    click(pointer(100, 100));
    expect(selection.ids).toEqual([]);
    selection.select(["r"]);
    click(pointer(150, 100));

    expect(selection.ids).toEqual(["r"]);
    expect(interaction.drawing?.vertices).toEqual([{ x: 100, y: 100 }, { x: 150, y: 100 }]);
    expect(sync.actions).toEqual([]);
  });

  it("takes no click from a press dragged past the threshold when its tool has no gesture", () => {
    interaction.selectTool("note");
    interaction.press(pointer(100, 100), 0, NO_MODIFIERS);
    interaction.move(pointer(112, 100));
    interaction.release(pointer(100, 100), NO_MODIFIERS);
    interaction.click(pointer(100, 100), NO_MODIFIERS);

    expect(sync.actions).toEqual([]);
  });

  it("starts no second gesture while one is under way", () => {
    expect(interaction.press(pointer(10, 10), 0, NO_MODIFIERS)).toBe("held");
    expect(interaction.press(pointer(10, 10), 0, NO_MODIFIERS)).toBe("none");
    expect(heard).toEqual(["pressed"]);
  });

  it("pans on a middle or right press, or a left one with Space held, taking the press over", () => {
    expect(interaction.press(pointer(10, 10), 1, NO_MODIFIERS)).toBe("taken");
    interaction.move(pointer(20, 10));
    interaction.release(pointer(20, 10), NO_MODIFIERS);

    expect(board.view.x).toBe(40);

    interaction.press(pointer(10, 10), 0, { shift: false, space: true });
    interaction.abandon();
    expect(sync.actions).toEqual([]);
  });

  it("returns to the select tool once a drawn room is added", () => {
    interaction.selectTool("room");

    drag({ x: 100, y: 100 }, { x: 140, y: 130 });

    expect(sentTypes()).toEqual([["add"]]);
    expect(interaction.tool).toBe("select");
  });

  it("keeps the tool when Shift is held at the release", () => {
    interaction.selectTool("room");

    drag({ x: 100, y: 100 }, { x: 140, y: 130 }, SHIFT);

    expect(interaction.tool).toBe("room");
  });

  it("keeps the tool after a gesture that adds nothing", () => {
    interaction.selectTool("room");

    drag({ x: 100, y: 100 }, { x: 140, y: 100 });

    expect(sync.actions).toEqual([]);
    expect(interaction.tool).toBe("room");
  });

  it("returns to the select tool once a click places an object, unless Shift is held", () => {
    interaction.selectTool("poi");
    interaction.click(pointer(200, 200), SHIFT);
    expect(interaction.tool).toBe("poi");

    interaction.click(pointer(300, 200), NO_MODIFIERS);
    expect(interaction.tool).toBe("select");
    expect(sentTypes()).toEqual([["add"], ["add"]]);
  });

  it("returns to the select tool once a click with a placing tool selects an object", () => {
    interaction.selectTool("line");

    interaction.click(pointer(10, 10), NO_MODIFIERS);

    expect(selection.ids).toEqual(["r"]);
    expect(interaction.tool).toBe("select");
  });

  it("asks for a placed note's focus after returning to the select tool", () => {
    interaction.selectTool("note");
    heard = [];

    interaction.click(pointer(200, 200), NO_MODIFIERS);

    expect(heard).toEqual(["tool select", expect.stringMatching(/^request /)]);
  });

  describe("drawing a polygon", () => {
    beforeEach(() => {
      interaction.setToolStyle("room", { shape: "poly" });
      interaction.selectTool("room");
      interaction.click(pointer(100, 100), NO_MODIFIERS);
      interaction.click(pointer(200, 100), NO_MODIFIERS);
    });

    it("takes each click as a vertex, even one on an object", () => {
      interaction.click(pointer(10, 10), NO_MODIFIERS);

      expect(interaction.drawing?.vertices).toEqual([
        { x: 100, y: 100 },
        { x: 200, y: 100 },
        { x: 10, y: 10 },
      ]);
      expect(interaction.overlay.drawing).toEqual(interaction.drawing?.vertices);
      expect(selection.ids).toEqual([]);
    });

    it("adds it on a click on its first vertex, returning to the select tool", () => {
      interaction.click(pointer(200, 200), NO_MODIFIERS);
      interaction.click(pointer(100, 100), NO_MODIFIERS);

      expect(sentTypes()).toEqual([["add"]]);
      expect(interaction.drawing).toBeNull();
      expect(interaction.tool).toBe("select");
    });

    it("adds it on a double click, keeping the tool with Shift held", () => {
      interaction.click(pointer(200, 200), NO_MODIFIERS);
      interaction.doubleClick(pointer(200, 200), SHIFT);

      expect(sentTypes()).toEqual([["add"]]);
      expect(interaction.tool).toBe("room");
    });

    it("adds it when finished with enough vertices", () => {
      interaction.click(pointer(200, 200), NO_MODIFIERS);
      interaction.finishPolygon(NO_MODIFIERS);

      expect(sentTypes()).toEqual([["add"]]);
    });

    it("is abandoned, adding nothing, keeping the tool", () => {
      interaction.abandonPolygon();

      expect(interaction.drawing).toBeNull();
      expect(sync.actions).toEqual([]);
      expect(interaction.tool).toBe("room");
    });

    it("is abandoned by a tool change", () => {
      interaction.selectTool("poi");

      expect(interaction.drawing).toBeNull();
      expect(sync.actions).toEqual([]);
    });
  });

  describe("its overlay", () => {
    it("shows the handles of the one selected object", () => {
      selection.select(["r"]);

      expect(interaction.overlay.handles.map(({ role }) => role)).toEqual(["corner", "corner", "corner", "corner"]);
      expect(interaction.handles()).toEqual(interaction.overlay.handles);
    });

    it("shows the marquee while it is dragged, and nothing once released", () => {
      interaction.press(pointer(100, 100), 0, NO_MODIFIERS);
      interaction.move(pointer(150, 150));

      expect(interaction.overlay.marquee).toEqual([
        { x: 100, y: 100 },
        { x: 150, y: 150 },
      ]);

      interaction.release(pointer(150, 150), NO_MODIFIERS);
      expect(interaction.overlay).toEqual({ handles: [], drawing: null, sizeReadout: null, marquee: null, stroke: null });
    });

    it("shows the size of a room being drawn until the gesture ends", () => {
      interaction.selectTool("room");
      interaction.press(pointer(100, 100), 0, NO_MODIFIERS);
      interaction.move(pointer(130, 120));

      expect(interaction.sizeReadout()?.text).toBe("30 × 20");
      expect(interaction.overlay.sizeReadout).toEqual(interaction.sizeReadout());

      interaction.release(pointer(130, 120), NO_MODIFIERS);
      expect(interaction.sizeReadout()).toBeNull();
    });

    it("shows the line's stroke in the line tool's ink", () => {
      interaction.selectTool("line");
      interaction.setToolStyle("line", { color: "#123456" });
      interaction.press(pointer(100, 100), 0, NO_MODIFIERS);
      interaction.move(pointer(150, 100));

      expect(interaction.overlay.stroke).toEqual({ points: [{ x: 100, y: 100 }, { x: 150, y: 100 }], color: "#123456" });
    });
  });

  it("reports a refused image upload", async () => {
    upload = { refusal: "image_too_large" };

    await interaction.dropImage(new Blob(), { x: 0, y: 0 });

    expect(sync.refusals).toEqual(["image_too_large"]);
  });

  it("reports an image upload that went unanswered, which is not retried", async () => {
    await interaction.pasteImage(new Blob(), { x: 0, y: 0 });

    expect(sync.refusals).toEqual([UPLOAD_UNANSWERED]);
  });
});
