import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BoardObject, OpEvent, Snapshot } from "../src/domain/wire";
import { GHOST_FADES } from "../src/render/animation/curves";
import { STILL } from "../src/render/animation/frame";
import { createChamber } from "../src/state/chamber.svelte";
import type { Chamber } from "../src/state/chamber.svelte";
import type { ChamberPorts } from "../src/state/ports";
import { opEvent, room } from "./domain-fixtures";

const measure = (text: string, size: number): number => text.length * size * 0.5;

function snapshotOf(...objects: BoardObject[]): Snapshot {
  return { client_id: "me", meta: { name: "Crypt", skull: false }, seq: 1, objects, peers: [{ client_id: "me", name: "Alda" }] };
}

describe("chamber animations", () => {
  let send: (name: string, data: Snapshot | OpEvent) => void;
  let chamber: Chamber;
  let hidden: boolean;
  let onHide: () => void;

  const hide = (): void => {
    hidden = true;
    onHide();
  };

  beforeEach(() => {
    const encoder = new TextEncoder();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (opened) => void (controller = opened) });

    send = (name, data) => controller.enqueue(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`));
    hidden = false;
    onHide = () => {};

    const ports: ChamberPorts = {
      measure,
      fetch: () => Promise.resolve(new Response(body)),
      timer: () => {},
      navigate: () => {},
      clip: () => ({ addEventListener: () => {}, play: () => Promise.resolve() }),
      visibility: {
        get hidden() {
          return hidden;
        },
        onHide: (listener) => void (onHide = listener),
      },
      storage: { get: () => null, set: () => true },
    };

    chamber = createChamber("/c/crypt", ports);
    chamber.connect();
  });

  const received = (seq: number): Promise<void> => vi.waitFor(() => expect(chamber.model.seq).toBe(seq));

  it("leaves the ghost of another member's move where the object was laid out before the op", async () => {
    send("snapshot", snapshotOf(room("r", 0, 0, 40, 40)));
    await received(1);
    const laidOutBefore = chamber.entryOf("r");

    send("op", opEvent(2, { op_id: "o", type: "update", id: "r", kind: "room", patch: { x: 100 } }));
    await received(2);

    expect(chamber.entryOf("r")).not.toEqual(laidOutBefore);
    expect(chamber.animator.tick(0).frame.ghosts).toEqual([{ item: laidOutBefore, alpha: GHOST_FADES.full.peak }]);
  });

  it("forgets running animations on a snapshot", async () => {
    send("snapshot", snapshotOf(room("r", 0, 0, 40, 40)));
    await received(1);
    send("op", opEvent(2, { op_id: "o", type: "delete", id: "r" }));
    await received(2);
    expect(chamber.animator.tick(0).running).toBe(true);

    send("snapshot", { ...snapshotOf(), seq: 3 });
    await received(3);

    expect(chamber.animator.tick(0)).toEqual({ frame: STILL, running: false });
  });

  it("starts no animation for an op received while the tab is hidden", async () => {
    send("snapshot", snapshotOf(room("r", 0, 0, 40, 40)));
    await received(1);
    hide();

    send("op", opEvent(2, { op_id: "o", type: "delete", id: "r" }));
    await received(2);

    expect(chamber.animator.tick(0)).toEqual({ frame: STILL, running: false });
  });

  it("forgets running animations when the tab is hidden", async () => {
    send("snapshot", snapshotOf(room("r", 0, 0, 40, 40)));
    await received(1);
    send("op", opEvent(2, { op_id: "o", type: "delete", id: "r" }));
    await received(2);
    expect(chamber.animator.tick(0).running).toBe(true);

    hide();

    expect(chamber.animator.tick(0)).toEqual({ frame: STILL, running: false });
  });
});
