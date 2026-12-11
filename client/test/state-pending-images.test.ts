import { describe, expect, it, vi } from "vitest";

import { droppedImageAdd } from "../src/domain/image-add";
import { RECONNECT_DELAYS_MS } from "../src/domain/sync";
import type { Fetch } from "../src/domain/sync";
import type { Snapshot, UploadedImage } from "../src/domain/wire";
import { Board } from "../src/state/board.svelte";
import { createChamber } from "../src/state/chamber.svelte";
import { PendingImages } from "../src/state/pending-images.svelte";
import { Selection } from "../src/state/selection.svelte";
import { EDITS_PAUSED } from "../src/state/sync.svelte";
import { objectsOf, room } from "./domain-fixtures";
import { fakeSync } from "./state-fake-sync";
import { fakeServer } from "./state-server";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;
const add = () => droppedImageAdd("i", { width: 400, height: 200 }, { x: 150, y: 100 }, objectsOf(), 0);
const IMAGE: UploadedImage = { file: "a.png", natural_w: 400, natural_h: 200 };

function seated() {
  const sync = fakeSync();
  const board = new Board(sync, textMeasure);
  const images = new PendingImages(board, sync);
  const selection = new Selection();

  sync.snapshotOf(room("r", 0, 0, 40, 40));
  board.changed.on(({ shown }) => selection.prune(shown));

  // Holds the placeholder with its upload still to be answered; its add is sent through `sync`.
  function held() {
    let answer!: (image: UploadedImage | null) => void;
    const done = images.hold(
      add(),
      () => new Promise((resolve) => void (answer = resolve)),
      () => sync.submitAction([{ type: "add", object: add() }]),
    );

    return {
      async answer(image: UploadedImage | null) {
        answer(image);
        await done;
      },
    };
  }

  return { sync, board, images, selection, held };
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
    const { sync, board, images, held } = seated();

    const upload = held();
    expect(board.shown.has("i")).toBe(true);
    expect(images.count).toBe(1);
    expect(images.ids).toEqual(["i"]);
    expect(images.isPlaceholder("i")).toBe(true);

    await upload.answer(IMAGE);
    expect(images.isPlaceholder("i")).toBe(false);
    expect(images.count).toBe(1);

    sync.settle(sync.actions[0]!.opId);
    expect(images.count).toBe(0);
  });

  it("moves the placeholder before issue without sending an op", () => {
    const { sync, board, images, held } = seated();
    held();

    images.move("i", { ...add(), x: 170, y: 130 });

    expect(board.shown.get("i")).toMatchObject({ x: 170, y: 130 });
    expect(sync.actions).toEqual([]);
  });

  it("restores the selection replaced by the placeholder when the upload fails", async () => {
    const { sync, board, images, selection, held } = seated();
    selection.select(["r"]);
    const upload = held();
    selection.placed(["i"]);
    expect(selection.ids).toEqual(["i"]);

    await upload.answer(null);

    expect(sync.actions).toEqual([]);
    expect(board.shown.has("i")).toBe(false);
    expect(selection.ids).toEqual(["r"]);
    expect(images.count).toBe(0);
  });

  it("goes when its add is refused because edits are paused, restoring the selection", async () => {
    const { sync, board, images, selection, held } = seated();
    selection.select(["r"]);
    const upload = held();
    selection.placed(["i"]);
    sync.editsPaused = true;

    await upload.answer(IMAGE);

    expect(sync.refusals).toEqual([EDITS_PAUSED]);
    expect(board.shown.has("i")).toBe(false);
    expect(selection.ids).toEqual(["r"]);
    expect(images.count).toBe(0);
  });

  it("goes when its upload throws", async () => {
    const { board, images } = seated();

    const failing = images.hold(add(), () => Promise.reject(new Error("broken")), () => "op");

    await expect(failing).rejects.toThrow("broken");
    expect(board.shown.has("i")).toBe(false);
    expect(images.count).toBe(0);
  });

  it("never sends an add refused while paused, even once the connection returns and resyncs", async () => {
    const { server, chamber, snapshot, answerUpload } = await seatWithHeldUpload();
    const refusals: string[] = [];
    chamber.sync.refused.on(({ code }) => void refusals.push(code));
    chamber.selection.select(["r"]);

    const pasting = chamber.interaction.pasteImage(new Blob(), { x: 150, y: 100 });
    await vi.waitFor(() => expect(chamber.pendingImages.count).toBe(1));
    server.end();
    await vi.waitFor(() => expect(chamber.sync.connection).toBe("disconnected"));
    answerUpload();
    await pasting;

    expect(refusals).toEqual([EDITS_PAUSED]);
    expect(chamber.pendingImages.count).toBe(0);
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
    const { sync, board, selection, held } = seated();
    const upload = held();
    selection.placed(["i"]);
    await upload.answer(IMAGE);
    const { opId } = sync.actions[0]!;
    sync.apply({ seq: 2, client_id: "me", op: { op_id: opId, type: "add", object: board.shown.get("i") as never }, effects: [] });

    sync.settle(opId);

    expect(board.shown.has("i")).toBe(true);
    expect(selection.ids).toEqual(["i"]);
  });
});
