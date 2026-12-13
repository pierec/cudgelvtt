import { describe, expect, it, vi } from "vitest";

import { pastedImageAdd } from "../src/domain/image-add";
import type { ImageSize } from "../src/domain/image-add";
import { RECONNECT_DELAYS_MS, UPLOAD_UNANSWERED } from "../src/domain/sync";
import type { Fetch, Upload } from "../src/domain/sync";
import type { ObjectOpDraft, OpEvent, Snapshot, UploadedImage } from "../src/domain/wire";
import type { ImageItem } from "../src/render/layout";
import { Board } from "../src/state/board.svelte";
import { createChamber } from "../src/state/chamber.svelte";
import { Edits } from "../src/state/edits";
import { IMAGE_UNREADABLE, IMAGE_UNSUPPORTED, ImageAdds, MARKER_DELAY_MS } from "../src/state/image-adds.svelte";
import type { ImageAddAt } from "../src/state/image-adds.svelte";
import { Selection } from "../src/state/selection.svelte";
import { EDITS_PAUSED } from "../src/state/sync.svelte";
import { frame, objectsOf, opEvent, room } from "./domain-fixtures";
import { fakeSync, imageAddEvents } from "./state-fake-sync";
import type { FakeSync } from "./state-fake-sync";
import { fakeServer } from "./state-server";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;
const WHERE: ImageAddAt = { id: "i", at: { x: 150, y: 100 }, placement: "drop", grid: () => 0 };
const IMAGE: UploadedImage = { file: "a.png", natural_w: 400, natural_h: 200 };
const png = (): Blob => new Blob([], { type: "image/png" });

function seated() {
  const sync = fakeSync();
  const board = new Board(sync, textMeasure);
  const selection = new Selection();
  const uploads: ((upload: Upload) => void)[] = [];
  const images: ImageAdds = new ImageAdds({
    sync: { ...imageAddEvents(sync), refuse: sync.refuse, upload: () => new Promise((resolve) => void uploads.push(resolve)) },
    board,
    selection,
    imageSize: async () => ({ width: 400, height: 200 }),
    timer: () => () => {},
    send: (ops, sending) => edits.send(ops, sending),
  });
  const edits = new Edits({ chamberPath: "/c/crypt", sync, board, selection, images, grid: () => 0 });

  sync.snapshotOf(room("r", 0, 0, 40, 40));
  board.changed.on(({ shown }) => selection.prune(shown));

  // Begins an add, returning once its placeholder shows, with its upload still to be answered.
  async function adding() {
    const done = images.add([png()], WHERE);
    await vi.waitFor(() => expect(uploads).toHaveLength(1));

    return {
      async answer(upload: Upload) {
        uploads[0]!(upload);
        await done;
      },
    };
  }

  const sentOps = () => sync.actions.map(({ ops }) => ops);

  return { sync, board, images, selection, edits, adding, sentOps };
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
    motion: () => true,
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
    expect(images.unissued).toBe(true);

    await upload.answer({ uploaded: IMAGE });
    expect(images.isPlaceholder("i")).toBe(false);
    expect(images.unissued).toBe(false);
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

    images.edit("i", { parent: "", x: 170, y: 130 });

    expect(board.shown.get("i")).toMatchObject({ x: 170, y: 130 });
    expect(sync.actions).toEqual([]);
  });

  it("adds the image in the box its placeholder was moved to", async () => {
    const { images, adding, sentOps } = seated();
    const upload = await adding();

    images.edit("i", { parent: "", x: 170, y: 130 });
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
      sync: { ...imageAddEvents(fakeSync()), refuse: () => {}, upload: () => Promise.reject(new Error("broken")) },
      board,
      selection: new Selection(),
      imageSize: async () => ({ width: 400, height: 200 }),
      timer: () => () => {},
      send: () => "op",
    });

    await expect(images.add([png()], WHERE)).rejects.toThrow("broken");
    expect(board.shown.has("i")).toBe(false);
    expect(images.count).toBe(0);
  });

  it("never sends an add refused while paused, even once the connection returns and resyncs", async () => {
    const { server, chamber, snapshot, answerUpload } = await seatWithHeldUpload();
    const refusals: string[] = [];
    chamber.sync.refused.on(({ code }) => void refusals.push(code));
    chamber.selection.select(["r"]);

    const pasting = chamber.interaction.pasteImage([png()], { x: 150, y: 100 });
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

// A seat whose size reads, marker delays and uploads wait for the test, laying out markers as pulsing.
function seatedSlow(grid = 0) {
  const sync = fakeSync();
  const board = new Board(sync, textMeasure, (id) => {
    const placement = images.markerPlacement(id);

    return placement && { placement, pulsing: true };
  });
  const selection = new Selection();
  const timers: { run: () => void; ms: number; stopped: boolean }[] = [];
  const reads: { resolve: (size: ImageSize) => void; reject: (error: Error) => void }[] = [];
  const uploads: { resolve: (upload: Upload) => void; signal: AbortSignal | undefined }[] = [];
  const images: ImageAdds = new ImageAdds({
    sync: { ...imageAddEvents(sync), refuse: sync.refuse, upload: (_file, signal) => new Promise((resolve) => void uploads.push({ resolve, signal })) },
    board,
    selection,
    imageSize: () => new Promise((resolve, reject) => void reads.push({ resolve, reject })),
    timer: (run, ms) => {
      const timer = { run, ms, stopped: false };
      timers.push(timer);

      return () => void (timer.stopped = true);
    },
    send: (ops, sending) => edits.send(ops, sending),
  });
  const edits = new Edits({ chamberPath: "/c/crypt", sync, board, selection, images, grid: () => grid });

  sync.snapshotOf(room("r", 0, 0, 40, 40));
  board.changed.on(({ shown }) => selection.prune(shown));

  const where = (placement: "drop" | "paste" = "drop", id = "i"): ImageAddAt => ({ id, at: { x: 152, y: 103 }, placement, grid: () => grid });
  const waited = (): void => timers.filter((timer) => !timer.stopped).forEach((timer) => timer.run());
  const itemOf = (id: string): ImageItem | undefined => board.renderList.find((item): item is ImageItem => item.id === id && item.kind === "image");
  const read = async (id = "i", index = 0): Promise<void> => {
    reads[index]!.resolve({ width: 400, height: 200 });
    await vi.waitFor(() => expect(board.shown.get(id)?.w).toBe(100));
  };

  return { sync, board, images, selection, edits, timers, reads, uploads, where, waited, itemOf, read };
}

describe("an image add whose size is still unread", () => {
  it("counts from the drop, waiting MARKER_DELAY_MS to show anything", () => {
    const { board, images, selection, timers, where } = seatedSlow();
    selection.select(["r"]);

    void images.add([png()], where());

    expect(images.count).toBe(1);
    expect(images.ids).toEqual([]);
    expect(board.shown.has("i")).toBe(false);
    expect(selection.ids).toEqual(["r"]);
    expect(timers.map(({ ms }) => ms)).toEqual([MARKER_DELAY_MS]);
  });

  it("shows a selected drop-point marker at the snapped point once the delay passes", () => {
    const { board, images, selection, where, waited, itemOf } = seatedSlow(10);
    selection.select(["r"]);

    void images.add([png()], where());
    waited();

    expect(board.shown.get("i")).toMatchObject({ kind: "image", parent: "", x: 150, y: 105, w: 0, h: 0 });
    expect(images.ids).toEqual(["i"]);
    expect(images.markerPlacement("i")).toBe("drop");
    expect(itemOf("i")?.marker).toEqual({ x: 150, y: 105, pulsing: true });
    expect(selection.ids).toEqual(["i"]);
  });

  it("goes straight to the box when the size arrives before the delay", async () => {
    const { board, images, selection, timers, where, read } = seatedSlow(10);

    void images.add([png()], where());
    await read();

    expect(board.shown.get("i")).toMatchObject({ x: 150, y: 105, w: 100, h: 50 });
    expect(timers.every((timer) => timer.stopped)).toBe(true);
    expect(images.markerPlacement("i")).toBeUndefined();
    expect(selection.ids).toEqual(["i"]);
  });

  it("becomes its box at the drop point, the marker's id kept", async () => {
    const { board, images, where, waited, read, itemOf } = seatedSlow();

    void images.add([png()], where());
    waited();
    await read();

    expect(board.shown.get("i")).toMatchObject({ x: 152, y: 103, w: 100, h: 50 });
    expect(itemOf("i")?.marker).toBeUndefined();
  });

  it("places the box from where the marker was moved", async () => {
    const { board, images, where, waited, read } = seatedSlow(10);

    void images.add([png()], where("paste"));
    waited();
    images.edit("i", { parent: "", x: 200, y: 200 });
    await read();

    expect(board.shown.get("i")).toMatchObject({ x: 150, y: 175, w: 100, h: 50 });
  });

  it("never takes back a selection the member made while the marker showed", async () => {
    const { images, selection, where, waited, read } = seatedSlow();

    void images.add([png()], where());
    waited();
    selection.select(["r"]);
    await read();

    expect(selection.ids).toEqual(["r"]);
  });

  it("does not select a box that first shows after the member selected", async () => {
    const { images, selection, where, read } = seatedSlow();

    void images.add([png()], where());
    selection.select(["r"]);
    await read();

    expect(selection.ids).toEqual(["r"]);
  });

  it("takes the selection when the object selected at the drop goes before it shows", () => {
    const { sync, images, selection, where, waited } = seatedSlow();
    selection.select(["r"]);
    void images.add([png()], where());

    sync.snapshotOf();
    expect(selection.ids).toEqual([]);
    waited();

    expect(selection.ids).toEqual(["i"]);
  });

  it("removes the marker on a failed read, reporting it and restoring the selection", async () => {
    const { sync, board, images, selection, reads, uploads, where, waited } = seatedSlow();
    selection.select(["r"]);
    const adding = images.add([png()], where());
    waited();

    reads[0]!.reject(new Error("broken"));
    await adding;

    expect(sync.refusals).toEqual([IMAGE_UNREADABLE]);
    expect(uploads).toEqual([]);
    expect(board.shown.has("i")).toBe(false);
    expect(images.count).toBe(0);
    expect(selection.ids).toEqual(["r"]);
  });

  it("refuses files none of which the board can take, counting nothing", async () => {
    const { sync, board, images, reads, timers, where } = seatedSlow();

    await images.add([new Blob([], { type: "image/svg+xml" }), new Blob([], { type: "application/pdf" })], where());

    expect(sync.refusals).toEqual([IMAGE_UNSUPPORTED]);
    expect(reads).toEqual([]);
    expect(timers).toEqual([]);
    expect(images.count).toBe(0);
    expect(board.shown.has("i")).toBe(false);
  });
});

describe("an image add the member deletes before its op is issued", () => {
  it("goes while its size is unread, and nothing comes back when the size arrives", async () => {
    const { sync, board, images, timers, reads, uploads, where } = seatedSlow();
    const adding = images.add([png()], where());

    images.cancel("i");
    expect(images.count).toBe(0);
    expect(timers.every((timer) => timer.stopped)).toBe(true);

    reads[0]!.resolve({ width: 400, height: 200 });
    await adding;

    expect(board.shown.has("i")).toBe(false);
    expect(uploads).toEqual([]);
    expect(sync.actions).toEqual([]);
    expect(sync.refusals).toEqual([]);
  });

  it("goes as a marker on Delete, restoring the selection its drop replaced", async () => {
    const { sync, board, images, selection, edits, reads, where, waited } = seatedSlow();
    selection.select(["r"]);
    const adding = images.add([png()], where());
    waited();
    expect(selection.ids).toEqual(["i"]);

    edits.deleteSelection();

    expect(board.shown.has("i")).toBe(false);
    expect(selection.ids).toEqual(["r"]);
    expect(images.count).toBe(0);
    reads[0]!.reject(new Error("late"));
    await adding;
    expect(sync.actions).toEqual([]);
    expect(sync.refusals).toEqual([]);
  });

  it("aborts its upload as a box, sending no add and reporting nothing", async () => {
    const { sync, board, images, selection, edits, uploads, where, read } = seatedSlow();
    selection.select(["r"]);
    const adding = images.add([png()], where());
    await read();
    await vi.waitFor(() => expect(uploads).toHaveLength(1));

    edits.deleteSelection();

    expect(uploads[0]!.signal?.aborted).toBe(true);
    expect(board.shown.has("i")).toBe(false);
    expect(selection.ids).toEqual(["r"]);
    uploads[0]!.resolve({ uploaded: IMAGE });
    await adding;
    expect(sync.actions).toEqual([]);
    expect(sync.refusals).toEqual([]);
    expect(images.count).toBe(0);
  });

  it("deletes the rest of a selection as usual", async () => {
    const { sync, board, images, selection, edits, where, read } = seatedSlow();
    void images.add([png()], where());
    await read();
    selection.select(["i", "r"]);

    edits.deleteSelection();

    expect(sync.actions.map(({ ops }) => ops)).toEqual([[{ type: "delete", id: "r" }]]);
    expect(board.shown.has("i")).toBe(false);
  });

  it("is an ordinary image once its add is issued", async () => {
    const { sync, images, edits, selection, uploads, where, read } = seatedSlow();
    const adding = images.add([png()], where());
    await read();
    await vi.waitFor(() => expect(uploads).toHaveLength(1));
    uploads[0]!.resolve({ uploaded: IMAGE });
    await adding;
    selection.select(["i"]);

    edits.deleteSelection();

    expect(sync.actions.map(({ ops }) => ops).at(-1)).toEqual([{ type: "delete", id: "i" }]);
  });
});

describe("a copy made while an image add's op is not yet issued", () => {
  it("leaves out the add's box inside a copied room, so a duplicate adds only the room", async () => {
    const { sync, board, images, selection, edits, where, read } = seatedSlow();
    void images.add([png()], where());
    await read();
    images.edit("i", { parent: "r", x: 5, y: 5 });
    selection.select(["r"]);

    expect(edits.copySelection()?.objects.map(({ id }) => id)).toEqual(["r"]);

    edits.duplicateSelection();

    expect(sync.actions.map(({ ops }) => ops.map((op) => (op.type === "add" ? op.object.kind : op.type)))).toEqual([["room"]]);
  });
});

describe("an image add when the seat leaves", () => {
  it("never shows its marker, reads on into an upload or sends its add", async () => {
    const { sync, board, images, timers, reads, uploads, where, read } = seatedSlow();
    const uploading = images.add([png()], where("drop", "a"));
    await read("a", 0);
    await vi.waitFor(() => expect(uploads).toHaveLength(1));
    const reading = images.add([png()], where("drop", "b"));

    images.dispose();

    expect(timers.every((timer) => timer.stopped)).toBe(true);
    expect(uploads[0]!.signal?.aborted).toBe(true);
    reads[1]!.resolve({ width: 400, height: 200 });
    uploads[0]!.resolve({ uploaded: IMAGE });
    await Promise.all([uploading, reading]);

    expect(uploads).toHaveLength(1);
    expect(board.shown.has("b")).toBe(false);
    expect(sync.actions).toEqual([]);
    expect(sync.refusals).toEqual([]);
  });
});

describe("several image adds begun before any shows", () => {
  it("leave the later selected when the earlier shows first", async () => {
    const { images, selection, where, read } = seatedSlow();
    void images.add([png()], where("paste", "a"));
    void images.add([png()], where("paste", "b"));

    await read("a", 0);
    await read("b", 1);

    expect(selection.ids).toEqual(["b"]);
  });

  it("never let the earlier take the selection from the later", async () => {
    const { images, selection, where, read } = seatedSlow();
    void images.add([png()], where("paste", "a"));
    void images.add([png()], where("paste", "b"));

    await read("b", 1);
    await read("a", 0);

    expect(selection.ids).toEqual(["b"]);
  });

  it("let a later add take the selection an earlier add's showing gave", async () => {
    const { images, selection, where, read } = seatedSlow();
    void images.add([png()], where("paste", "a"));
    await read("a", 0);
    expect(selection.ids).toEqual(["a"]);

    void images.add([png()], where("paste", "b"));
    await read("b", 1);

    expect(selection.ids).toEqual(["b"]);
  });
});

describe("an image add the member edits before its op is issued", () => {
  it("keeps a label set on its marker through the box into its add, sending nothing before", async () => {
    const { sync, board, images, selection, edits, uploads, where, waited, itemOf, read } = seatedSlow();
    const adding = images.add([png()], where());
    waited();
    expect(selection.ids).toEqual(["i"]);

    edits.commitProps("i", { label: "Crypt map" });
    expect(board.shown.get("i")?.props).toMatchObject({ label: "Crypt map" });
    expect(itemOf("i")?.label?.text).toBe("Crypt map");
    expect(sync.actions).toEqual([]);

    await read();
    expect(board.shown.get("i")).toMatchObject({ w: 100, h: 50, props: { label: "Crypt map", natural_w: 400 } });
    await vi.waitFor(() => expect(uploads).toHaveLength(1));
    uploads[0]!.resolve({ uploaded: IMAGE });
    await adding;

    expect(sync.actions.map(({ ops }) => ops)).toMatchObject([[{ type: "add", object: { id: "i", w: 100, props: { file: "a.png", label: "Crypt map", natural_w: 400 } } }]]);
  });

  it("keeps a marker sent to the back below the room, through the box into its add", async () => {
    const { sync, board, images, edits, uploads, where, waited, read } = seatedSlow();
    const adding = images.add([png()], where());
    waited();
    const roomZ = board.shown.get("r")!.z;

    edits.reorderSelection(false);
    expect(board.shown.get("i")!.z).toBeLessThan(roomZ);
    expect(sync.actions).toEqual([]);

    await read();
    await vi.waitFor(() => expect(uploads).toHaveLength(1));
    expect(board.shown.get("i")!.z).toBeLessThan(roomZ);
    uploads[0]!.resolve({ uploaded: IMAGE });
    await adding;

    expect(sync.actions.map(({ ops }) => ops)).toMatchObject([[{ type: "add", object: { id: "i", z: roomZ - 1 } }]]);
  });

  it("keeps its edits when its marker is moved", () => {
    const { board, images, edits, where, waited } = seatedSlow();
    void images.add([png()], where());
    waited();
    edits.commitProps("i", { label: "Hall" });
    edits.reorderSelection(false);

    images.edit("i", { parent: "", x: 300, y: 300 });

    expect(board.shown.get("i")).toMatchObject({ x: 300, y: 300, props: { label: "Hall" } });
    expect(board.shown.get("i")!.z).toBeLessThan(board.shown.get("r")!.z);
  });

  it("never takes the image's own props from an edit", async () => {
    const { board, images, edits, where, waited, read } = seatedSlow();
    void images.add([png()], where());
    waited();
    const marker = board.shown.get("i")!;

    edits.patch(marker, { props: { ...marker.props, label: "Hall" } });
    await read();

    expect(board.shown.get("i")?.props).toMatchObject({ natural_w: 400, natural_h: 200, label: "Hall" });
  });
});

describe("a gesture's update to an image add before its op is issued", () => {
  it("goes to the add, sending nothing, and its label offset reaches the add op", async () => {
    const { sync, board, images, edits, uploads, where, waited, read } = seatedSlow();
    const adding = images.add([png()], where());
    waited();
    edits.commitProps("i", { label: "Hall" });
    const marker = board.shown.get("i")!;

    edits.send([{ type: "update", id: "i", kind: "image", patch: { props: { ...marker.props, label_at: { dx: 4, dy: 6 } } as never } }]);
    expect(sync.actions).toEqual([]);

    await read();
    await vi.waitFor(() => expect(uploads).toHaveLength(1));
    uploads[0]!.resolve({ uploaded: IMAGE });
    await adding;

    expect(sync.actions.map(({ ops }) => ops)).toMatchObject([[{ type: "add", object: { props: { label: "Hall", label_at: { dx: 4, dy: 6 }, natural_w: 400, file: "a.png" } } }]]);
  });

  it("moves a marker a group move carried as a point in the world", () => {
    const { sync, board, images, edits, where, waited } = seatedSlow();
    void images.add([png()], where());
    waited();

    edits.send([{ type: "update", id: "i", kind: "image", patch: { parent: "r", x: 10, y: 20 } }]);

    expect(sync.actions).toEqual([]);
    expect(board.shown.get("i")).toMatchObject({ parent: "", x: 10, y: 20, w: 0 });
  });
});

// The action sent as `opId` was refused.
function refuse(sync: FakeSync, opId: string): void {
  const action = sync.actions.find((each) => each.opId === opId)!;
  sync.settled.emit({ op: action.op, outcome: { refusal: "stale_object", unsent: false, ignored: false, seq: null } });
}

const RESIZE = { x: -10, y: -20, w: 60, h: 70 };
const moveRoom = (patch: object): ObjectOpDraft => ({ type: "update", id: "r", kind: "room", patch });
const moveImage = (patch: object): ObjectOpDraft => ({ type: "update", id: "i", kind: "image", patch });

describe("an image add in a room before its op is issued", () => {
  async function inRoom() {
    const seat = seated();
    const upload = await seat.adding();
    seat.images.edit("i", { parent: "r", x: 5, y: 5 });

    return { ...seat, upload };
  }

  it("stays in place in the world when another member resizes the room", async () => {
    const { sync, board, upload, sentOps } = await inRoom();

    sync.apply(opEvent(2, { op_id: "o", type: "update", id: "r", kind: "room", patch: RESIZE }));
    expect(board.shown.get("i")).toMatchObject({ parent: "r", x: 15, y: 25 });

    await upload.answer({ uploaded: IMAGE });
    expect(sentOps()).toMatchObject([[{ type: "add", object: { parent: "r", x: 15, y: 25 } }]]);
  });

  it("stays in place when a resync snapshot shows the room resized", async () => {
    const { sync, board } = await inRoom();

    sync.snapshotOf(room("r", RESIZE.x, RESIZE.y, RESIZE.w, RESIZE.h));

    expect(board.shown.get("i")).toMatchObject({ parent: "r", x: 15, y: 25 });
  });

  it("moves with the room another member moves", async () => {
    const { sync, board } = await inRoom();

    sync.apply(opEvent(2, { op_id: "o", type: "update", id: "r", kind: "room", patch: { x: 30, y: 30 } }));

    expect(board.shown.get("i")).toMatchObject({ parent: "r", x: 5, y: 5 });
  });

  it("goes without a notice when another member deletes the room", async () => {
    const { sync, board, images } = await inRoom();

    sync.apply(opEvent(2, { op_id: "o", type: "delete", id: "r" }));

    expect(images.count).toBe(0);
    expect(board.shown.has("i")).toBe(false);
    expect(sync.refusals).toEqual([]);
  });

  it("is released to the world where it is when another member deletes its frame", async () => {
    const { sync, board, images } = await inRoom();
    sync.snapshotOf(room("r", 0, 0, 40, 40), frame("f", 100, 50, 200, 200));
    images.edit("i", { parent: "f", x: 5, y: 5 });

    sync.apply(opEvent(2, { op_id: "o", type: "delete", id: "f" }));

    expect(board.shown.get("i")).toMatchObject({ parent: "", x: 105, y: 55 });
  });

  it("shows an action's change until the action applies, then keeps it", async () => {
    const { sync, board, edits, upload, sentOps } = await inRoom();

    const opId = edits.send([moveRoom({ x: 50 }), moveImage({ parent: "", x: 300, y: 300 })])!;
    expect(sentOps()).toEqual([[moveRoom({ x: 50 })]]);
    expect(board.shown.get("i")).toMatchObject({ parent: "", x: 300, y: 300 });

    sync.settle(opId);
    expect(board.shown.get("i")).toMatchObject({ parent: "", x: 300, y: 300 });

    await upload.answer({ uploaded: IMAGE });
    expect(sentOps().at(-1)).toMatchObject([{ type: "add", object: { parent: "", x: 300, y: 300 } }]);
  });

  it("is left as it was when the action is refused, keeping a later change", async () => {
    const { sync, board, edits, upload, sentOps } = await inRoom();
    const opId = edits.send([moveRoom({ x: 50 }), moveImage({ parent: "", x: 300, y: 300 })])!;
    edits.commitProps("i", { label: "Crypt map" });

    refuse(sync, opId);
    expect(board.shown.get("i")).toMatchObject({ parent: "r", x: 5, y: 5, props: { label: "Crypt map" } });

    await upload.answer({ uploaded: IMAGE });
    expect(sentOps().at(-1)).toMatchObject([{ type: "add", object: { parent: "r", x: 5, y: 5, props: { label: "Crypt map" } } }]);
  });

  it.each([
    ["applied", (sync: FakeSync, opId: string) => sync.settle(opId)],
    ["refused", refuse],
  ])("keeps a drag made while an earlier action is unanswered, once that action is %s", async (_, answer) => {
    const { sync, board, edits, upload, sentOps } = await inRoom();
    const opId = edits.send([moveRoom({ x: 50 }), moveImage({ parent: "", x: 300, y: 300 })])!;

    edits.send([moveImage({ parent: "", x: 400, y: 400, z: -1 })]);
    expect(board.shown.get("i")).toMatchObject({ parent: "", x: 400, y: 400, z: -1 });

    answer(sync, opId);
    expect(board.shown.get("i")).toMatchObject({ parent: "", x: 400, y: 400, z: -1 });

    await upload.answer({ uploaded: IMAGE });
    expect(sentOps().at(-1)).toMatchObject([{ type: "add", object: { parent: "", x: 400, y: 400, z: -1 } }]);
  });

  it("gives a later action's change once an earlier one is answered, whatever order their answers come in", async () => {
    const { sync, board, edits } = await inRoom();
    const earlier = edits.send([moveRoom({ x: 50 }), moveImage({ parent: "", x: 300, y: 300 })])!;
    const later = edits.send([moveRoom({ x: 60 }), moveImage({ parent: "", x: 400, y: 400 })])!;

    sync.settle(later);
    expect(board.shown.get("i")).toMatchObject({ x: 400, y: 400 });

    refuse(sync, earlier);
    expect(board.shown.get("i")).toMatchObject({ x: 400, y: 400 });
  });

  it("stays as it was when an applied action names a parent another member deleted first", async () => {
    const { sync, board, edits, upload, sentOps } = await inRoom();
    sync.snapshotOf(room("r", 0, 0, 40, 40), frame("f", 100, 50, 200, 200));
    const opId = edits.send([moveRoom({ x: 50 }), moveImage({ parent: "f", x: 5, y: 5 })])!;

    sync.apply(opEvent(2, { op_id: "o", type: "delete", id: "f" }));
    sync.settle(opId);
    expect(board.shown.get("i")).toMatchObject({ parent: "r", x: 5, y: 5 });

    await upload.answer({ uploaded: IMAGE });
    expect(sentOps().at(-1)).toMatchObject([{ type: "add", object: { parent: "r", x: 5, y: 5 } }]);
  });

  it("joins the frame this seat drew around it once the frame's add applies", async () => {
    const { sync, board, edits } = await inRoom();
    const drawn = frame("f", 100, 50, 200, 200);
    const opId = edits.send([{ type: "add", object: drawn }, moveImage({ parent: "f", x: 5, y: 5 })])!;

    sync.apply(opEvent(2, { op_id: opId, type: "add", object: drawn }, [], "me"), true);
    sync.settle(opId);

    expect(board.shown.get("i")).toMatchObject({ parent: "f", x: 5, y: 5 });
  });

  it("stays in place once, when this seat's resize is echoed before it settles", async () => {
    const { sync, board, edits } = await inRoom();
    const opId = edits.send([moveRoom(RESIZE), moveImage({ parent: "r", x: 15, y: 25 })])!;

    sync.apply(opEvent(2, { op_id: opId, ...moveRoom(RESIZE) } as OpEvent["op"], [], "me"), true);
    sync.settle(opId);

    expect(board.shown.get("i")).toMatchObject({ parent: "r", x: 15, y: 25 });
  });

  it("goes as this seat's delete of the room is sent, and stays gone once it is refused", async () => {
    const { sync, board, images, selection, edits } = await inRoom();
    selection.select(["r"]);

    edits.deleteSelection();
    expect(images.count).toBe(0);
    expect(board.shown.has("i")).toBe(false);

    refuse(sync, sync.actions[0]!.opId);
    expect(images.count).toBe(0);
  });

  it("stays when this seat's delete of the room is refused while edits are paused", async () => {
    const { sync, board, images, selection, edits } = await inRoom();
    selection.select(["r"]);
    sync.editsPaused = true;

    edits.deleteSelection();

    expect(sync.refusals).toEqual([EDITS_PAUSED]);
    expect(images.count).toBe(1);
    expect(board.shown.get("i")).toMatchObject({ parent: "r", x: 5, y: 5 });
  });
});

describe("a drag of an image add before its op is issued", () => {
  it("shows the placeholder where the drag has it, which only the drag's update makes its own", async () => {
    const { board, images, edits, adding } = seated();
    await adding();
    const box = board.shown.get("i")!;

    images.drag("i", { ...box, x: 300, y: 300 });
    expect(board.shown.get("i")).toMatchObject({ x: 300, y: 300 });

    images.drag("i", null);
    expect(board.shown.get("i")).toMatchObject({ x: 150, y: 100 });

    edits.send([moveImage({ parent: "", x: 300, y: 300 })]);
    expect(board.shown.get("i")).toMatchObject({ x: 300, y: 300 });
  });

  it("leaves a marker at its very paste point when the drag's update is refused while edits are paused", async () => {
    const { sync, board, images, edits, where, waited, read } = seatedSlow(10);
    void images.add([png()], where("paste"));
    waited();

    images.drag("i", { ...board.shown.get("i")!, x: 200, y: 200 });
    images.drag("i", null);
    sync.editsPaused = true;
    edits.send([moveImage({ parent: "", x: 200, y: 200 })]);
    sync.editsPaused = false;
    await read();

    const pasted = pastedImageAdd("i", { width: 400, height: 200 }, { x: 152, y: 103 }, objectsOf(room("r", 0, 0, 40, 40)), 10);
    expect(board.shown.get("i")).toMatchObject({ x: pasted.x, y: pasted.y });
  });
});

describe("an image add's marker in an action not yet answered", () => {
  it("goes back to its point when the action is refused", () => {
    const { sync, board, images, edits, where, waited } = seatedSlow();
    void images.add([png()], where());
    waited();

    const opId = edits.send([moveRoom({ x: 50 }), moveImage({ parent: "", x: 200, y: 200 })])!;
    expect(board.shown.get("i")).toMatchObject({ x: 200, y: 200 });

    refuse(sync, opId);
    expect(board.shown.get("i")).toMatchObject({ x: 152, y: 103 });
  });

  it("places its box from where the action takes it", async () => {
    const { sync, board, images, edits, where, waited, read } = seatedSlow();
    void images.add([png()], where());
    waited();
    const opId = edits.send([moveRoom({ x: 50 }), moveImage({ parent: "", x: 200, y: 200 })])!;

    await read();
    expect(board.shown.get("i")).toMatchObject({ x: 200, y: 200, w: 100, h: 50 });

    sync.settle(opId);
    expect(board.shown.get("i")).toMatchObject({ x: 200, y: 200, w: 100, h: 50 });
  });
});
