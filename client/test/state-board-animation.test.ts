import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BoardObject, OpEvent, Snapshot } from "../src/domain/wire";
import { GHOST_FADES } from "../src/render/animation/curves";
import { STILL } from "../src/render/animation/frame";
import { BoardStore } from "../src/state/board.svelte";
import { opEvent, room } from "./domain-fixtures";

const measure = (text: string, size: number): number => text.length * size * 0.5;

function snapshotOf(...objects: BoardObject[]): Snapshot {
  return { client_id: "me", meta: { name: "Crypt", skull: false }, seq: 1, objects, peers: [{ client_id: "me", name: "Alda" }] };
}

describe("board store animations", () => {
  let send: (name: string, data: Snapshot | OpEvent) => void;
  let store: BoardStore;
  let page: EventTarget & { hidden: boolean };

  const hide = (): void => {
    page.hidden = true;
    page.dispatchEvent(new Event("visibilitychange"));
  };

  beforeEach(() => {
    const encoder = new TextEncoder();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (opened) => void (controller = opened) });

    send = (name, data) => controller.enqueue(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`));
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(body)));
    page = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal("document", page);

    store = new BoardStore("/c/crypt", measure);
    store.connect();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const received = (seq: number): Promise<void> => vi.waitFor(() => expect(store.model.seq).toBe(seq));

  it("leaves the ghost of another member's move where the object was laid out before the op", async () => {
    send("snapshot", snapshotOf(room("r", 0, 0, 40, 40)));
    await received(1);
    const laidOutBefore = store.entryOf("r");

    send("op", opEvent(2, { op_id: "o", type: "update", id: "r", kind: "room", patch: { x: 100 } }));
    await received(2);

    expect(store.entryOf("r")).not.toEqual(laidOutBefore);
    expect(store.animator.tick(0).frame.ghosts).toEqual([{ item: laidOutBefore, alpha: GHOST_FADES.full.peak }]);
  });

  it("forgets running animations on a snapshot", async () => {
    send("snapshot", snapshotOf(room("r", 0, 0, 40, 40)));
    await received(1);
    send("op", opEvent(2, { op_id: "o", type: "delete", id: "r" }));
    await received(2);
    expect(store.animator.tick(0).running).toBe(true);

    send("snapshot", { ...snapshotOf(), seq: 3 });
    await received(3);

    expect(store.animator.tick(0)).toEqual({ frame: STILL, running: false });
  });

  it("starts no animation for an op received while the tab is hidden", async () => {
    send("snapshot", snapshotOf(room("r", 0, 0, 40, 40)));
    await received(1);
    hide();

    send("op", opEvent(2, { op_id: "o", type: "delete", id: "r" }));
    await received(2);

    expect(store.animator.tick(0)).toEqual({ frame: STILL, running: false });
  });

  it("forgets running animations when the tab is hidden", async () => {
    send("snapshot", snapshotOf(room("r", 0, 0, 40, 40)));
    await received(1);
    send("op", opEvent(2, { op_id: "o", type: "delete", id: "r" }));
    await received(2);
    expect(store.animator.tick(0).running).toBe(true);

    hide();

    expect(store.animator.tick(0)).toEqual({ frame: STILL, running: false });
  });
});
