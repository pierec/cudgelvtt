import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BoardObject, OpEvent, Snapshot } from "../src/domain/wire";
import type { RenderItem } from "../src/render/layout";
import { createChamber } from "../src/state/chamber.svelte";
import type { Chamber } from "../src/state/chamber.svelte";
import type { OpShown } from "../src/state/board.svelte";
import type { ChamberPorts } from "../src/state/ports";
import { opEvent, room } from "./domain-fixtures";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

function snapshotOf(...objects: BoardObject[]): Snapshot {
  return { client_id: "me", meta: { name: "Crypt", skull: false }, seq: 1, objects, peers: [{ client_id: "me", name: "Alda" }] };
}

describe("the chamber's shown ops", () => {
  let send: (name: string, data: Snapshot | OpEvent) => void;
  let chamber: Chamber;
  let shown: OpShown[];
  let laidOutWhenShown: (RenderItem | undefined)[];
  let resets: number;

  beforeEach(() => {
    const encoder = new TextEncoder();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (opened) => void (controller = opened) });

    send = (name, data) => controller.enqueue(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`));

    const ports: ChamberPorts = {
      textMeasure,
      fetch: () => Promise.resolve(new Response(body)),
      timer: () => () => {},
      clock: () => 0,
      navigate: () => {},
      imageSize: async () => ({ width: 40, height: 20 }),
      motion: () => true,
      clip: () => ({ addEventListener: () => {}, play: () => Promise.resolve(), pause: () => {} }),
      storage: { get: () => null, set: () => true },
    };

    chamber = createChamber("/c/crypt", ports);
    shown = [];
    laidOutWhenShown = [];
    resets = 0;
    chamber.board.opShown.on((op) => {
      shown.push(op);
      laidOutWhenShown.push(chamber.board.entryOf("r"));
    });
    chamber.board.reset.on(() => void resets++);
    chamber.sync.connect();
  });

  const received = (seq: number): Promise<void> => vi.waitFor(() => expect(chamber.sync.model.seq).toBe(seq));

  it("shows another member's op with the render list laid out before it, once the board is laid out after it", async () => {
    send("snapshot", snapshotOf(room("r", 0, 0, 40, 40)));
    await received(1);
    const laidOutBefore = chamber.board.entryOf("r");
    const event = opEvent(2, { op_id: "o", type: "update", id: "r", kind: "room", patch: { x: 100 } });

    send("op", event);
    await received(2);

    expect(shown).toHaveLength(1);
    expect(shown[0]!.event).toEqual(event);
    expect(shown[0]!.renderListBefore).toEqual([laidOutBefore]);
    expect(shown[0]!.before.get("r")?.x).toBe(0);
    expect(shown[0]!.after.get("r")?.x).toBe(100);
    expect(shown[0]!.own).toBe(false);
    expect(laidOutWhenShown[0]).toEqual(chamber.board.entryOf("r"));
    expect(laidOutWhenShown[0]).not.toEqual(laidOutBefore);
  });

  it("shows this seat's own op as its own", async () => {
    send("snapshot", snapshotOf(room("r", 0, 0, 40, 40)));
    await received(1);

    send("op", opEvent(2, { op_id: "o", type: "delete", id: "r" }, [], "me"));
    await received(2);

    expect(shown.map(({ own }) => own)).toEqual([true]);
  });

  it("resets on each snapshot", async () => {
    send("snapshot", snapshotOf(room("r", 0, 0, 40, 40)));
    await received(1);
    send("snapshot", { ...snapshotOf(), seq: 3 });
    await received(3);

    expect(resets).toBe(2);
    expect(shown).toEqual([]);
  });
});
