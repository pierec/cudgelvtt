import { describe, expect, it, vi } from "vitest";

import { droppedImageAdd } from "../src/domain/image-add";
import type { ImageSize } from "../src/domain/image-add";
import { RECONNECT_DELAYS_MS, UPLOAD_UNANSWERED } from "../src/domain/sync";
import type { Fetch, Upload } from "../src/domain/sync";
import type { Snapshot, UploadedImage } from "../src/domain/wire";
import { Board } from "../src/state/board.svelte";
import { createChamber } from "../src/state/chamber.svelte";
import { Edits } from "../src/state/edits";
import { ImageAdds } from "../src/state/image-adds.svelte";
import { Selection } from "../src/state/selection.svelte";
import { EDITS_PAUSED } from "../src/state/sync.svelte";
import { objectsOf, room } from "./domain-fixtures";
import { fakeSync } from "./state-fake-sync";
import { fakeServer } from "./state-server";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;
const placeAt = (size: ImageSize) => droppedImageAdd("i", size, { x: 150, y: 100 }, objectsOf(), 0);
const IMAGE: UploadedImage = { file: "a.png", natural_w: 400, natural_h: 200 };

function seated() {
  const sync = fakeSync();
  const board = new Board(sync, textMeasure);
  const selection = new Selection();
  const uploads: ((upload: Upload) => void)[] = [];
  const images: ImageAdds = new ImageAdds({
    sync: { settled: sync.settled, refuse: sync.refuse, upload: () => new Promise((resolve) => void uploads.push(resolve)) },
    board,
    selection,
    imageSize: async () => ({ width: 400, height: 200 }),
    submit: (ops, selected) => edits.submit(ops, selected),
  });
  const edits = new Edits({ chamberPath: "/c/crypt", sync, board, selection, images, grid: () => 0 });

  sync.snapshotOf(room("r", 0, 0, 40, 40));
  board.changed.on(({ shown }) => selection.prune(shown));

  // Begins an add, returning once its placeholder shows, with its upload still to be answered.
  async function adding() {
    const done = images.add(new Blob(), placeAt);
    await vi.waitFor(() => expect(uploads).toHaveLength(1));

    return {
      async answer(upload: Upload) {
        uploads[0]!(upload);
        await done;
      },
    };
  }

  const sentOps = () => sync.actions.map(({ ops }) => ops);

  return { sync, board, images, selection, adding, sentOps };
}

// A whole chamber over a fake server, whose image uploads wait to be answered.
async function seatWithHeldUpload() {
  const server = fakeServer();
  let answerUpload!: () => void;
  const fetch: Fetch = (input, init) =>
    input.endsWith("/img") ? new Promise((resolve) => void (answerUpload = () => resolve(new Response(JSON.stringify(IMAGE))))) : server.fetch(input, init);
  const chamber = createChamber("/c/crypt", {
    textMeasure,
    fetch,
    timer: () => () => {},
    clock: () => 0,
    navigate: () => {},
    imageSize: async () => ({ width: 400, height: 200 }),
    clip: () => ({ addEventListener: () => {}, play: () => Promise.resolve(), pause: () => {} }),
    storage: { get: () => null, set: () => true },
  });
  const snapshot: Snapshot = { client_id: "me", meta: { name: "Crypt", skull: false }, seq: 1, objects: [room("r", 0, 0, 40, 40)], peers: [{ client_id: "me", name: "Alda" }] };

  chamber.sync.connect();
  server.send("snapshot", snapshot);
  await vi.waitFor(() => expect(chamber.sync.connection).toBe("connected"));

  return { server, chamber, snapshot, answerUpload: () => answerUpload() };
}

describe("a pending image add", () => {
  it("shows its placeholder and counts from the drop until it settles", async () => {
    const { sync, board, images, adding } = seated();

    const upload = await adding();
    expect(board.shown.get("i")).toMatchObject({ x: 150, y: 100, w: 100, h: 50 });
    expect(images.count).toBe(1);
    expect(images.ids).toEqual(["i"]);
    expect(images.isPlaceholder("i")).toBe(true);

    await upload.answer({ uploaded: IMAGE });
    expect(images.isPlaceholder("i")).toBe(false);
    expect(images.count).toBe(1);

    sync.settle(sync.actions[0]!.opId);
    expect(images.count).toBe(0);
  });

  it("selects its placeholder in the same step that shows it", async () => {
    const { board, selection, adding } = seated();
    const selectedWhenShown: boolean[] = [];
    selection.changed.on(({ ids }) => void selectedWhenShown.push(ids.includes("i") && board.shown.has("i")));

    await adding();

    expect(selectedWhenShown).toEqual([true]);
  });

  it("adds the uploaded image in the placeholder's box", async () => {
    const { adding, sentOps } = seated();
    const upload = await adding();

    await upload.answer({ uploaded: IMAGE });

    expect(sentOps()).toMatchObject([[{ type: "add", object: { id: "i", x: 150, y: 100, w: 100, h: 50, props: { file: "a.png" } } }]]);
  });

  it("does not take the selection again when its add is issued", async () => {
    const { selection, adding } = seated();
    const upload = await adding();
    selection.select(["r"]);

    await upload.answer({ uploaded: IMAGE });

    expect(selection.ids).toEqual(["r"]);
  });

  it("keeps the shown box when the upload reports different pixels", async () => {
    const { adding, sentOps } = seated();
    const upload = await adding();

    await upload.answer({ uploaded: { file: "b.png", natural_w: 800, natural_h: 400 } });

    expect(sentOps()).toMatchObject([[{ type: "add", object: { w: 100, h: 50, props: { file: "b.png", natural_w: 800, natural_h: 400 } } }]]);
  });

  it("moves the placeholder before issue without sending an op", async () => {
    const { sync, board, images, adding } = seated();
    await adding();

    images.move("i", { ...placeAt({ width: 400, height: 200 }), x: 170, y: 130 });

    expect(board.shown.get("i")).toMatchObject({ x: 170, y: 130 });
    expect(sync.actions).toEqual([]);
  });

  it("adds the image in the box its placeholder was moved to", async () => {
    const { images, adding, sentOps } = seated();
    const upload = await adding();

    images.move("i", { ...placeAt({ width: 400, height: 200 }), x: 170, y: 130 });
    await upload.answer({ uploaded: IMAGE });

    expect(sentOps()).toMatchObject([[{ type: "add", object: { id: "i", x: 170, y: 130, w: 100, h: 50 } }]]);
  });

  it.each<[string, Upload, string]>([
    ["is refused", { refusal: "image_too_large" }, "image_too_large"],
    ["goes unanswered", { unreachable: true }, UPLOAD_UNANSWERED],
  ])("goes when its upload %s, reporting it and restoring the selection", async (_, failed, code) => {
    const { sync, board, images, selection, adding } = seated();
    selection.select(["r"]);
    const upload = await adding();
    expect(selection.ids).toEqual(["i"]);

    await upload.answer(failed);

    expect(sync.refusals).toEqual([code]);
    expect(sync.actions).toEqual([]);
    expect(board.shown.has("i")).toBe(false);
    expect(selection.ids).toEqual(["r"]);
    expect(images.count).toBe(0);
  });

  it("goes when its add is refused because edits are paused, restoring the selection", async () => {
    const { sync, board, images, selection, adding } = seated();
    selection.select(["r"]);
    const upload = await adding();
    sync.editsPaused = true;

    await upload.answer({ uploaded: IMAGE });

    expect(sync.refusals).toEqual([EDITS_PAUSED]);
    expect(board.shown.has("i")).toBe(false);
    expect(selection.ids).toEqual(["r"]);
    expect(images.count).toBe(0);
  });

  it("goes when its upload throws", async () => {
    const board = new Board(fakeSync(), textMeasure);
    const images = new ImageAdds({
      sync: { settled: fakeSync().settled, refuse: () => {}, upload: () => Promise.reject(new Error("broken")) },
      board,
      selection: new Selection(),
      imageSize: async () => ({ width: 400, height: 200 }),
      submit: () => "op",
    });

    await expect(images.add(new Blob(), placeAt)).rejects.toThrow("broken");
    expect(board.shown.has("i")).toBe(false);
    expect(images.count).toBe(0);
  });

  it("never sends an add refused while paused, even once the connection returns and resyncs", async () => {
    const { server, chamber, snapshot, answerUpload } = await seatWithHeldUpload();
    const refusals: string[] = [];
    chamber.sync.refused.on(({ code }) => void refusals.push(code));
    chamber.selection.select(["r"]);

    const pasting = chamber.interaction.pasteImage(new Blob(), { x: 150, y: 100 });
    await vi.waitFor(() => expect(chamber.imageAdds.count).toBe(1));
    server.end();
    await vi.waitFor(() => expect(chamber.sync.connection).toBe("disconnected"));
    answerUpload();
    await pasting;

    expect(refusals).toEqual([EDITS_PAUSED]);
    expect(chamber.imageAdds.count).toBe(0);
    expect([...chamber.board.shown.keys()]).toEqual(["r"]);
    expect(chamber.selection.ids).toEqual(["r"]);

    await vi.waitFor(() => expect(chamber.sync.connection).toBe("resyncing"), { timeout: RECONNECT_DELAYS_MS[0]! + 2000 });
    server.send("snapshot", snapshot);
    await vi.waitFor(() => expect(chamber.sync.connection).toBe("connected"));
    await new Promise((resume) => setTimeout(resume, 0));

    expect(server.posted).toEqual([]);
    chamber.dispose();
  });

  it("keeps an echoed image shown after its placeholder and preview go", async () => {
    const { sync, board, selection, adding } = seated();
    const upload = await adding();
    await upload.answer({ uploaded: IMAGE });
    const { opId } = sync.actions[0]!;
    sync.apply({ seq: 2, client_id: "me", op: { op_id: opId, type: "add", object: board.shown.get("i") as never }, effects: [] });

    sync.settle(opId);

    expect(board.shown.has("i")).toBe(true);
    expect(selection.ids).toEqual(["i"]);
  });
});
