import { describe, expect, it } from "vitest";

import { UPLOAD_UNANSWERED } from "../src/domain/sync";
import type { Upload } from "../src/domain/sync";
import { clickWithTool, doubleClickToSelect, pasteImage, placeImage } from "../src/tools/clicks";
import type { ToolContext } from "../src/tools/context";
import { drawnOn, finishPolygon } from "../src/tools/polygon";
import type { Drawing } from "../src/tools/polygon";
import { note, poi, room } from "./domain-fixtures";
import { fakeContext } from "./tools-fake-context";

const IMAGE = { file: "a.png", natural_w: 40, natural_h: 20 };

describe("a click with a tool", () => {
  it("selects the object it hits with the select tool", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)], { selection: ["x"] });

    clickWithTool(fake.ctx, "select", { x: 10, y: 10 }, false);

    expect(fake.ctx.selection).toEqual(["r"]);
  });

  it("toggles the object it hits with Shift held", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40), room("s", 100, 0, 40, 40)], { selection: ["s"] });

    clickWithTool(fake.ctx, "select", { x: 10, y: 10 }, true);
    expect(fake.ctx.selection).toEqual(["s", "r"]);

    clickWithTool(fake.ctx, "select", { x: 110, y: 10 }, true);
    expect(fake.ctx.selection).toEqual(["r"]);
  });

  it("clears the selection on empty board, unless Shift is held", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)], { selection: ["r"] });

    clickWithTool(fake.ctx, "select", { x: 500, y: 500 }, true);
    expect(fake.ctx.selection).toEqual(["r"]);

    clickWithTool(fake.ctx, "select", { x: 500, y: 500 }, false);
    expect(fake.ctx.selection).toEqual([]);
  });

  it("beckons the object it hits without selecting it, which ends the tool's turn", () => {
    const fake = fakeContext([room("r", 10, 20, 30, 40)], { selection: ["x"] });

    clickWithTool(fake.ctx, "beckon", { x: 15, y: 25 }, false);

    expect(fake.commands).toEqual([{ name: "beckon", target: { id: "r", x: 10, y: 20, w: 30, h: 40 } }, { name: "toolDone" }]);
    expect(fake.ctx.selection).toEqual(["x"]);
  });

  it("beckons the world point clicked on empty board", () => {
    const fake = fakeContext([room("r", 10, 20, 30, 40)]);

    clickWithTool(fake.ctx, "beckon", { x: 250.5, y: -60 }, false);

    expect(fake.commands).toEqual([{ name: "beckon", target: { x: 250.5, y: -60, w: 0, h: 0 } }, { name: "toolDone" }]);
  });

  it("places a room with the room tool on empty board, which ends the tool's turn", () => {
    const fake = fakeContext([]);

    clickWithTool(fake.ctx, "room", { x: 100, y: 100 }, false);

    expect(fake.submitted()).toMatchObject([[{ type: "add", object: { kind: "room" } }]]);
    expect(fake.commands.at(-1)).toEqual({ name: "toolDone" });
  });

  it("selects an object with the room tool instead of placing one", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)]);

    clickWithTool(fake.ctx, "room", { x: 10, y: 10 }, false);

    expect(fake.submitted()).toEqual([]);
    expect(fake.commands).toEqual([{ name: "select", ids: ["r"] }, { name: "toolDone" }]);
  });

  it("ends the note tool's turn before asking for the placed note's focus", () => {
    const fake = fakeContext([]);

    clickWithTool(fake.ctx, "note", { x: 10, y: 10 }, false);

    const [added] = fake.submitted()[0] ?? [];
    expect(added).toMatchObject({ type: "add", object: { kind: "note" } });
    expect(fake.commands.slice(1)).toEqual([{ name: "toolDone" }, { name: "requestNote", id: added?.type === "add" ? added.object.id : "", caret: undefined }]);
  });

  it("selects a POI with the POI tool, and places one anywhere else", () => {
    const fake = fakeContext([poi("p", 0, 0), room("r", 100, 100, 40, 40)]);

    clickWithTool(fake.ctx, "poi", { x: 5, y: 5 }, false);
    clickWithTool(fake.ctx, "poi", { x: 120, y: 120 }, false);

    expect(fake.commands[0]).toEqual({ name: "select", ids: ["p"] });
    expect(fake.submitted()).toMatchObject([[{ type: "add", object: { kind: "poi" } }]]);
  });

  it("starts a polygon with the room tool set to polygon", () => {
    const fake = fakeContext([], { style: { shape: "poly" } });

    const started = clickWithTool(fake.ctx, "room", { x: 12, y: 18 }, false);

    expect(started).toEqual({ kind: "room", vertices: [{ x: 12, y: 18 }] });
    expect(fake.commands).toEqual([]);
  });
});

describe("the polygon being drawn", () => {
  const triangle: Drawing = {
    kind: "room",
    vertices: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ],
  };

  it("takes each click as a vertex", () => {
    const fake = fakeContext([room("r", 40, 40, 10, 10)]);

    expect(drawnOn(fake.ctx, triangle, { x: 45, y: 45 })?.vertices).toHaveLength(4);
  });

  it("is finished by a click on its first vertex", () => {
    expect(drawnOn(fakeContext([]).ctx, triangle, { x: 1, y: 1 })).toBeNull();
  });

  it("becomes one add, which ends the tool's turn", () => {
    const fake = fakeContext([]);

    finishPolygon(fake.ctx, triangle);

    expect(fake.submitted()).toMatchObject([[{ type: "add", object: { kind: "room", props: { shape: "poly" } } }]]);
    expect(fake.commands.at(-1)).toEqual({ name: "toolDone" });
  });

  it("adds nothing with fewer than three vertices", () => {
    const fake = fakeContext([]);

    finishPolygon(fake.ctx, { kind: "room", vertices: triangle.vertices.slice(0, 2) });

    expect(fake.commands).toEqual([]);
  });
});

describe("a double click with the select tool", () => {
  it("asks for a note's focus with the caret where it was clicked", () => {
    const fake = fakeContext([note("n", 0, 0)]);

    doubleClickToSelect(fake.ctx, { x: 10, y: 10 });

    expect(fake.commands).toMatchObject([{ name: "requestNote", id: "n" }]);
  });

  it("removes a polygon vertex, offsetting the children so they stay put when the anchor moves", () => {
    const points = [{ x: 0, y: 0 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }, { x: 0, y: 0.5 }];
    const fake = fakeContext([room("r", 40, 40, 100, 100, {}, { shape: "poly", points }), note("n", 20, 20, { parent: "r", w: 10, h: 10 })], { selection: ["r"] });

    doubleClickToSelect(fake.ctx, { x: 40, y: 40 });

    expect(fake.submitted()).toMatchObject([[{ type: "update", id: "r", patch: { x: 40, y: 90 } }, { type: "update", id: "n", patch: { x: 20, y: -30 } }]]);
  });

  it("does nothing on empty board", () => {
    const fake = fakeContext([]);

    doubleClickToSelect(fake.ctx, { x: 10, y: 10 });

    expect(fake.commands).toEqual([]);
  });
});

describe("an image", () => {
  it("dropped shows a placeholder from the local pixels before uploading, then adds it there", async () => {
    const fake = fakeContext([], { upload: { uploaded: IMAGE }, imageSize: { width: 400, height: 200 } });

    await placeImage(fake.ctx, new Blob(), { x: 20, y: 30 });

    expect(fake.commands[0]).toMatchObject({ name: "beginImageAdd", object: { kind: "image", x: 20, y: 30, w: 100, h: 50 } });
    expect(fake.submitted()).toMatchObject([[{ type: "add", object: { kind: "image", x: 20, y: 30, w: 100, h: 50 } }]]);
  });

  it("pasted shows a placeholder centered on the point before uploading, then adds it there", async () => {
    const fake = fakeContext([], { upload: { uploaded: IMAGE }, imageSize: { width: 400, height: 200 } });
    const dropping = pasteImage(fake.ctx, new Blob(), { x: 20, y: 30 });

    await dropping;

    expect(fake.commands[0]).toMatchObject({ name: "beginImageAdd", object: { kind: "image", x: -30, y: 5, w: 100, h: 50 } });
    expect(fake.submitted()).toMatchObject([[{ type: "add", object: { kind: "image", x: -30, y: 5, w: 100, h: 50 } }]]);
  });

  it("dropped is added under the adding action begun at the drop", async () => {
    const fake = fakeContext([], { upload: { uploaded: IMAGE } });
    const dropping = placeImage(fake.ctx, new Blob(), { x: 20, y: 30 });
    const placedMeanwhile = fake.ctx.beginAdding();

    await dropping;

    expect(fake.commands.at(-1)).toMatchObject({ name: "submit", action: placedMeanwhile - 1 });
  });

  it("pasted is added under the adding action begun at the keypress", async () => {
    const fake = fakeContext([], { upload: { uploaded: IMAGE } });
    const pasting = pasteImage(fake.ctx, new Blob(), { x: 20, y: 30 });
    const placedMeanwhile = fake.ctx.beginAdding();

    await pasting;

    expect(fake.commands.at(-1)).toMatchObject({ name: "submit", action: placedMeanwhile - 1 });
  });

  it("keeps the shown box when the upload reports different pixels", async () => {
    const fake = fakeContext([], { upload: { uploaded: { file: "b.png", natural_w: 800, natural_h: 400 } }, imageSize: { width: 400, height: 200 } });

    await placeImage(fake.ctx, new Blob(), { x: 20, y: 30 });

    expect(fake.submitted()).toMatchObject([[{ type: "add", object: { w: 100, h: 50, props: { file: "b.png", natural_w: 800, natural_h: 400 } } }]]);
  });

  it("uses the placeholder's moved box for the add", async () => {
    const fake = fakeContext([], { upload: { uploaded: IMAGE }, imageSize: { width: 400, height: 200 } });
    let answer!: (upload: Upload) => void;
    const ctx: ToolContext = { ...fake.ctx, upload: () => new Promise((resolve) => void (answer = resolve)) };

    const dropping = placeImage(ctx, new Blob(), { x: 150, y: 100 });
    await new Promise((resolve) => setTimeout(resolve, 0));

    const [id] = fake.ctx.selection;
    fake.ctx.moveImageAdd(id!, { ...fake.ctx.imageAddObject(id!)!, x: 170, y: 130 });

    answer({ uploaded: IMAGE });
    await dropping;

    expect(fake.submitted()).toMatchObject([[{ type: "add", object: { id, x: 170, y: 130, w: 100, h: 50 } }]]);
  });

  it("ends the placeholder when the upload fails", async () => {
    const fake = fakeContext([], { upload: { refusal: "image_too_large" } });

    await placeImage(fake.ctx, new Blob(), { x: 20, y: 30 });

    expect(fake.commands).toContainEqual({ name: "beginImageAdd", object: expect.objectContaining({ kind: "image" }) });
    expect(fake.commands).toContainEqual({ name: "endImageAdd", id: expect.any(String) });
    expect(fake.submitted()).toEqual([]);
  });

  it("whose upload is refused is reported refused", async () => {
    const fake = fakeContext([], { upload: { refusal: "image_too_large" } });

    await placeImage(fake.ctx, new Blob(), { x: 20, y: 30 });

    expect(fake.commands).toContainEqual({ name: "refused", code: "image_too_large" });
    expect(fake.commands).toContainEqual({ name: "endImageAdd", id: expect.any(String) });
  });

  it("whose upload went unanswered is reported unanswered", async () => {
    const fake = fakeContext([], { upload: { unreachable: true } });

    await pasteImage(fake.ctx, new Blob(), { x: 20, y: 30 });

    expect(fake.commands).toContainEqual({ name: "refused", code: UPLOAD_UNANSWERED });
    expect(fake.commands).toContainEqual({ name: "endImageAdd", id: expect.any(String) });
  });
});
