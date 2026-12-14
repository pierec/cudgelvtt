import { beforeEach, describe, expect, it, vi } from "vitest";

import { SQUARE_GUIDE } from "../src/domain/geometry";
import type { Upload } from "../src/domain/sync";
import { screenToWorld, zoomByFactor } from "../src/domain/view";
import type { BeckonTarget, HexObject, Point } from "../src/domain/wire";
import { Board } from "../src/state/board.svelte";
import { Edits } from "../src/state/edits";
import { IMAGE_UNSUPPORTED, IMAGE_UPLOADING, ImageAdds } from "../src/state/image-adds.svelte";
import { Interaction } from "../src/state/interaction.svelte";
import { Selection } from "../src/state/selection.svelte";
import { EDITS_PAUSED } from "../src/state/sync.svelte";
import type { Modifiers, PointerAt } from "../src/tools/context";
import { note, room } from "./domain-fixtures";
import { fakeSync, imageAddEvents } from "./state-fake-sync";
import type { FakeSync } from "./state-fake-sync";
import { NO_MODIFIERS, SHIFT } from "./tools-fake-context";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

const pointer = (x: number, y: number): PointerAt => ({ world: { x, y }, client: { x: x * 4, y: y * 4 } });

describe("the interaction", () => {
  let sync: FakeSync;
  let board: Board;
  let selection: Selection;
  let images: ImageAdds;
  let edits: Edits;
  let interaction: Interaction;
  let heard: string[];
  let beckoned: BeckonTarget[];
  let upload: () => Promise<Upload>;

  beforeEach(() => {
    sync = fakeSync();
    board = new Board(sync, textMeasure);
    selection = new Selection();
    upload = async () => ({ uploaded: { file: "a.png", natural_w: 400, natural_h: 200 } });
    images = new ImageAdds({
      sync: { ...imageAddEvents(sync), refuse: sync.refuse, upload: () => upload() },
      board,
      selection,
      imageSize: async () => ({ width: 400, height: 200 }),
      timer: () => () => {},
      send: (ops, sending) => edits.send(ops, sending),
    });
    edits = new Edits({ chamberPath: "/c/crypt", sync, board, selection, images, grid: () => interaction.grid() });
    heard = [];
    beckoned = [];
    interaction = new Interaction({
      sync,
      board,
      selection,
      edits,
      images,
      beckons: { send: (target) => void beckoned.push(target) },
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
    edits.send([{ type: "add", object: room("p", 200, 200, 40, 40) }]);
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

  it("toggles snapping on and off", () => {
    interaction.toggleSnapping();
    expect(interaction.snapping).toBe(true);

    interaction.toggleSnapping();
    expect(interaction.snapping).toBe(false);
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
    expect(interaction.drawing()).toEqual([{ x: 100, y: 100 }, { x: 150, y: 100 }]);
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

  describe("carrying out what a step comes to", () => {
    let events: string[];

    beforeEach(() => {
      events = [];
      const submit = sync.submitAction.bind(sync);
      sync.submitAction = (ops) => {
        const opId = submit(ops);
        if (opId !== null) {
          events.push(`sent ${ops.map((op) => op.type).join(" ")}`);
        }

        return opId;
      };
      selection.changed.on(({ ids }) => void events.push(`selected ${ids.length}`));
      interaction.toolChanged.on(({ tool }) => void events.push(`tool ${tool}`));
      interaction.noteRequested.on(() => void events.push("note page"));
    });

    it("sends a placed note, selects it, returns to select, then asks for its page", () => {
      interaction.selectTool("note");
      events = [];

      interaction.click(pointer(200, 200), NO_MODIFIERS);

      expect(events).toEqual(["sent add", "selected 1", "tool select", "note page"]);
    });

    it("clears the selection before a measurement's end returns to select", () => {
      interaction.selectTool("ruler");
      interaction.click(pointer(100, 100), NO_MODIFIERS);
      selection.select(["r"]);
      events = [];

      interaction.click(pointer(130, 140), NO_MODIFIERS);

      expect(events).toEqual(["selected 0", "tool select"]);
    });

    it("sends a drawn room, selects it, then returns to select", () => {
      interaction.selectTool("room");
      events = [];

      drag({ x: 100, y: 100 }, { x: 140, y: 130 });

      expect(events).toEqual(["sent add", "selected 1", "tool select"]);
    });

    it("sends a finished polygon, selects it, then returns to select with no mode under way", () => {
      interaction.setToolStyle("room", { shape: "poly" });
      interaction.selectTool("room");
      interaction.click(pointer(100, 100), NO_MODIFIERS);
      interaction.click(pointer(200, 100), NO_MODIFIERS);
      interaction.click(pointer(200, 200), NO_MODIFIERS);
      events = [];

      interaction.confirmMode(NO_MODIFIERS);

      expect(events).toEqual(["sent add", "selected 1", "tool select"]);
      expect(interaction.mode).toBeNull();
    });
  });

  describe("with an image add whose upload is under way", () => {
    let id: string;

    beforeEach(async () => {
      upload = () => new Promise(() => {});
      void interaction.dropImage([new Blob([], { type: "image/png" })], { x: 100, y: 100 });
      await vi.waitFor(() => expect(images.ids).toHaveLength(1));
      id = images.ids[0]!;
    });

    it("moves the placeholder a drag carries, sending nothing", () => {
      drag({ x: 110, y: 110 }, { x: 140, y: 130 });

      expect(board.shown.get(id)).toMatchObject({ x: 130, y: 120, w: 100, h: 50 });
      expect(sync.actions).toEqual([]);
      expect(sync.refusals).toEqual([]);
    });

    it("puts a placeholder dragged while edits are paused back where the drag began, with the paused notice", () => {
      sync.editsPaused = true;

      drag({ x: 110, y: 110 }, { x: 140, y: 130 });

      expect(board.shown.get(id)).toMatchObject({ x: 100, y: 100, w: 100, h: 50 });
      expect(sync.refusals).toEqual([EDITS_PAUSED]);
    });

    it.each([
      ["the image is still uploading", false, IMAGE_UPLOADING],
      ["edits are paused, while they are", true, EDITS_PAUSED],
    ])("refuses a line drawn onto the placeholder, saying %s", (_case, paused, code) => {
      interaction.selectTool("line");
      sync.editsPaused = paused;

      drag({ x: 300, y: 300 }, { x: 150, y: 125 });

      expect(sync.refusals).toEqual([code]);
      expect(sync.actions).toEqual([]);
      expect(interaction.tool).toBe("line");
      expect(selection.ids).toEqual([id]);
      expect([...board.shown.values()].map((object) => object.kind).sort()).toEqual(["image", "room"]);
    });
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

      expect(interaction.drawing()).toEqual([
        { x: 100, y: 100 },
        { x: 200, y: 100 },
        { x: 10, y: 10 },
      ]);
      expect(interaction.overlay.drawing).toEqual(interaction.drawing());
      expect(selection.ids).toEqual([]);
    });

    it("adds it on a click on its first vertex, returning to the select tool", () => {
      interaction.click(pointer(200, 200), NO_MODIFIERS);
      interaction.click(pointer(100, 100), NO_MODIFIERS);

      expect(sentTypes()).toEqual([["add"]]);
      expect(interaction.drawing()).toBeNull();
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
      interaction.confirmMode(NO_MODIFIERS);

      expect(sentTypes()).toEqual([["add"]]);
    });

    it("is abandoned, adding nothing, keeping the tool", () => {
      interaction.cancelMode();

      expect(interaction.drawing()).toBeNull();
      expect(sync.actions).toEqual([]);
      expect(interaction.tool).toBe("room");
    });

    it("is abandoned by a tool change", () => {
      interaction.selectTool("poi");

      expect(interaction.drawing()).toBeNull();
      expect(sync.actions).toEqual([]);
    });

    it("is over before its add is sent", () => {
      const submit = sync.submitAction.bind(sync);
      const drawnAtSubmit: unknown[] = [];
      sync.submitAction = (ops) => {
        drawnAtSubmit.push(interaction.drawing());
        return submit(ops);
      };

      interaction.click(pointer(200, 200), NO_MODIFIERS);
      interaction.confirmMode(NO_MODIFIERS);

      expect(sentTypes()).toEqual([["add"]]);
      expect(drawnAtSubmit).toEqual([null]);
    });

    it("leaves the double click of its finishing click to the select tool", () => {
      interaction.click(pointer(200, 200), NO_MODIFIERS);
      sync.snapshotOf(room("r", 0, 0, 40, 40), note("n", 90, 90));
      interaction.click(pointer(100, 100), NO_MODIFIERS, 2);
      interaction.doubleClick(pointer(120, 140), NO_MODIFIERS);

      expect(sentTypes()).toEqual([["add"]]);
      expect(interaction.tool).toBe("select");
      expect(heard).toContain("request n");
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
      expect(interaction.overlay).toEqual({ handles: [], drawing: null, sizeReadout: null, marquee: null, stroke: null, ruler: null });
    });

    it("shows the size of a room being drawn until the gesture ends", () => {
      interaction.selectTool("room");
      interaction.press(pointer(100, 100), 0, NO_MODIFIERS);
      interaction.move(pointer(130, 120));

      expect(interaction.sizeReadout()?.text).toBe("3 × 2 sq");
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

  describe("the ruler", () => {
    function clickAt(x: number, y: number, mods: Modifiers = NO_MODIFIERS, clickCount = 1): void {
      interaction.click(pointer(x, y), mods, clickCount);
    }

    it("anchors on the first click, then returns to select after the second", () => {
      interaction.selectTool("ruler");
      clickAt(100, 100);

      expect(interaction.tool).toBe("ruler");
      expect(interaction.ruler()?.from).toEqual({ x: 100, y: 100 });

      interaction.move(pointer(130, 140));
      expect(interaction.ruler()).toEqual({ from: { x: 100, y: 100 }, to: { x: 130, y: 140 }, text: "5 sq", step: null });
      clickAt(130, 140);

      expect(interaction.ruler()).toBeNull();
      expect(interaction.tool).toBe("select");
      expect(sync.actions).toEqual([]);
    });

    it("keeps the unsnapped end under the pointer through a middle drag and release", () => {
      interaction.selectTool("ruler");
      clickAt(100, 100);
      const atScreen = (x: number, y: number): PointerAt => ({
        world: screenToWorld(board.view, x, y),
        client: { x, y },
      });

      interaction.press(atScreen(480, 400), 1, NO_MODIFIERS);
      interaction.move(atScreen(520, 400));
      expect(interaction.ruler()?.to).toEqual({ x: 120, y: 100 });

      interaction.release(atScreen(560, 400), NO_MODIFIERS);
      expect(interaction.ruler()).toEqual({ from: { x: 100, y: 100 }, to: { x: 120, y: 100 }, text: "2 sq", step: null });
    });

    it("reprojects the unsnapped end when zoom changes without a pointer move", () => {
      interaction.selectTool("ruler");
      clickAt(100, 100);
      interaction.move(pointer(140, 100));

      board.changeView((view) => zoomByFactor(view, 400, 400, 2));

      expect(interaction.ruler()).toEqual({ from: { x: 100, y: 100 }, to: { x: 120, y: 100 }, text: "2 sq", step: null });
    });

    it("snaps the moving end to a cell center, and re-snaps it when snapping toggles mid-measure", () => {
      interaction.selectTool("ruler");
      interaction.snapping = true;
      clickAt(102, 102);
      interaction.move(pointer(132, 142));

      expect(interaction.ruler()?.to).toEqual({ x: 135, y: 145 });

      interaction.snapping = false;

      expect(interaction.ruler()?.to).toEqual({ x: 132, y: 142 });
      expect(interaction.ruler()?.from).toEqual({ x: 105, y: 105 });
    });

    it("takes an object's center as the reference when one is under the click", () => {
      interaction.selectTool("ruler");
      interaction.snapping = true;
      clickAt(10, 10);

      expect(interaction.ruler()?.from).toEqual({ x: 20, y: 20 });
    });

    it("keeps the ruler on Shift completion and lets another measure begin", () => {
      interaction.selectTool("ruler");
      clickAt(100, 100);
      clickAt(130, 140, SHIFT);

      expect(interaction.ruler()).toBeNull();
      expect(interaction.tool).toBe("ruler");
      expect(sync.actions).toEqual([]);

      clickAt(200, 200);
      expect(interaction.ruler()?.from).toEqual({ x: 200, y: 200 });
    });

    it("cancels on Esc without changing tools, and a manual tool switch still cancels", () => {
      interaction.selectTool("ruler");
      clickAt(100, 100);
      interaction.cancelMode();

      expect(interaction.ruler()).toBeNull();
      expect(interaction.tool).toBe("ruler");
      expect(sync.actions).toEqual([]);

      clickAt(100, 100);
      interaction.selectTool("select");

      expect(interaction.ruler()).toBeNull();
      expect(interaction.tool).toBe("select");
      expect(sync.actions).toEqual([]);
    });

    it("does not run a select double-click action after a fast ruler completion", () => {
      sync.snapshotOf(note("n", 0, 0));
      interaction.selectTool("ruler");
      clickAt(20, 20);
      clickAt(25, 25, NO_MODIFIERS, 2);
      interaction.doubleClick(pointer(25, 25), NO_MODIFIERS);

      expect(interaction.tool).toBe("select");
      expect(heard).not.toContain("request n");
      expect(sync.actions).toEqual([]);
    });

    it("ignores a double click while measuring", () => {
      sync.snapshotOf(note("n", 0, 0));
      interaction.selectTool("ruler");
      clickAt(20, 20);
      interaction.doubleClick(pointer(25, 25), NO_MODIFIERS);

      expect(interaction.ruler()?.from).toEqual({ x: 20, y: 20 });
      expect(interaction.tool).toBe("ruler");
      expect(heard).not.toContain("request n");
    });

    it("lets the next press's double click act after a fast ruler completion", () => {
      sync.snapshotOf(note("n", 0, 0));
      interaction.selectTool("ruler");
      clickAt(20, 20);
      clickAt(25, 25, NO_MODIFIERS, 2);
      interaction.press(pointer(25, 25), 0, NO_MODIFIERS);
      interaction.release(pointer(25, 25), NO_MODIFIERS);
      interaction.doubleClick(pointer(25, 25), NO_MODIFIERS);

      expect(heard).toContain("request n");
    });

    it("fixes the anchor under the hex guide before click-away switches to square", () => {
      const hex: HexObject = {
        id: "h",
        kind: "hex",
        parent: "",
        x: 0,
        y: 0,
        w: 40,
        h: 40 * Math.sqrt(3) / 2,
        rot: 0,
        z: 1,
        props: { orientation: "flat", label: "", color: "#d9d2c3" },
      };
      sync.snapshotOf(hex);
      selection.select([hex.id]);
      interaction.selectTool("ruler");

      expect(interaction.guide).toEqual({ kind: "hex", orientation: "flat", size: 40 });

      interaction.snapping = true;
      clickAt(51, 38);

      expect(selection.ids).toEqual([]);
      expect(interaction.guide).toEqual(SQUARE_GUIDE);
      expect(interaction.ruler()?.from.x).toBe(50);
      expect(interaction.ruler()?.from.y).toBeCloseTo(20 * Math.sqrt(3));
      expect(interaction.ruler()?.to).toEqual({ x: 55, y: 35 });

      selection.select([hex.id]);
      clickAt(100, 100);
      expect(selection.ids).toEqual([]);
      expect(interaction.ruler()).toBeNull();
    });
  });

  it("adds a dropped image at the drop", async () => {
    await interaction.dropImage([new Blob([], { type: "image/png" })], { x: 20, y: 30 });

    expect(sync.actions.map(({ ops }) => ops)).toMatchObject([[{ type: "add", object: { kind: "image", x: 20, y: 30, w: 100, h: 50 } }]]);
  });

  it("adds a pasted image centered on the point", async () => {
    await interaction.pasteImage([new Blob([], { type: "image/png" })], { x: 20, y: 30 });

    expect(sync.actions.map(({ ops }) => ops)).toMatchObject([[{ type: "add", object: { kind: "image", x: -30, y: 5, w: 100, h: 50 } }]]);
  });

  it("adds only the first file the board can take", async () => {
    await interaction.dropImage([new Blob([], { type: "application/pdf" }), new Blob([], { type: "image/webp" }), new Blob([], { type: "image/png" })], { x: 20, y: 30 });

    expect(sync.actions).toHaveLength(1);
    expect(sync.refusals).toEqual([]);
  });

  it("refuses a drop with no file the board can take, adding nothing", async () => {
    await interaction.dropImage([new Blob([], { type: "image/svg+xml" }), new Blob([], { type: "image/heic" })], { x: 20, y: 30 });

    expect(sync.refusals).toEqual([IMAGE_UNSUPPORTED]);
    expect(sync.actions).toEqual([]);
    expect(images.count).toBe(0);
  });
});
