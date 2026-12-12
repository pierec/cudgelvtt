import { describe, expect, it, vi } from "vitest";

import type { BeckonNotice } from "../src/domain/beckon";
import { createModel } from "../src/domain/model";
import type { PlayfulNotice } from "../src/domain/skull-notices";
import { PX_PER_UNIT } from "../src/domain/view";
import { Beckons } from "../src/state/beckons.svelte";
import { createChamber } from "../src/state/chamber.svelte";
import { NOTICE_MS, Notices } from "../src/state/notices.svelte";
import { point } from "./domain-fixtures";
import { fakeServer } from "./state-server";

// A timer and a clock that move only when told to.
function fakeTime() {
  const pending: { run: () => void; at: number }[] = [];
  let now = 0;

  return {
    timer: (run: () => void, ms: number) => {
      const entry = { run, at: now + ms };
      pending.push(entry);

      return () => {
        const index = pending.indexOf(entry);
        if (index >= 0) {
          pending.splice(index, 1);
        }
      };
    },
    clock: () => now,
    advance(ms: number) {
      now += ms;
      for (const entry of pending.filter((timed) => timed.at <= now)) {
        pending.splice(pending.indexOf(entry), 1);
        entry.run();
      }
    },
  };
}

async function seat() {
  const server = fakeServer();
  const time = fakeTime();
  const chamber = createChamber("/c/crypt", {
    textMeasure: (text, size) => text.length * size * 0.5,
    fetch: server.fetch,
    timer: time.timer,
    clock: time.clock,
    navigate: () => {},
    imageSize: async () => ({ width: 40, height: 20 }),
    motion: () => true,
    clip: () => ({ addEventListener: () => {}, play: () => Promise.resolve(), pause: () => {} }),
    storage: { get: () => null, set: () => true },
  });

  chamber.sync.connect();
  server.send("snapshot", {
    client_id: "alice",
    meta: { name: "Crypt", skull: false },
    seq: 1,
    objects: [{ ...point("well", 150, 100), props: { shape: "point", label: "Well", color: "#c9a66b" } }],
    peers: [{ client_id: "alice", name: "Alice" }],
  });
  await vi.waitFor(() => expect(chamber.sync.model.seq).toBe(1));

  return { server, time, chamber };
}

const WELL = { id: "well", x: 150, y: 100, w: 0, h: 0 };

describe("a seat's own beckon", () => {
  it("lights the target at once and confirms it once the server accepts", async () => {
    const { server, chamber } = await seat();

    chamber.beckons.send(WELL);

    expect(chamber.beckons.lights).toEqual([{ name: "Alice", target: WELL, own: true, since: 0 }]);
    expect(chamber.playful.items).toEqual([]);

    await vi.waitFor(() => expect(chamber.playful.items).toEqual([{ status: "beckon", name: "Alice", text: "You beckon to the Well", own: true, target: WELL }]));
    expect(server.signals).toEqual([{ type: "beckon", target: WELL }]);
    expect(server.posted).toEqual([]);
    expect(chamber.sync.undoDepth()).toBe(0);
  });

  it("shows no confirmation and one notice when the server refuses", async () => {
    const { server, chamber } = await seat();
    server.answerBeckons({ status: 400, body: { error: "invalid_payload" } });

    chamber.beckons.send(WELL);

    await vi.waitFor(() => expect(chamber.notices.items).toEqual([{ code: "beckon_failed", message: "Beckon failed." }]));
    expect(chamber.playful.items).toEqual([]);
  });

  it("ends the session as well when the server refuses the session", async () => {
    const { server, chamber } = await seat();
    server.answerBeckons({ status: 401, body: { error: "invalid_session" } });

    chamber.beckons.send(WELL);

    await vi.waitFor(() => expect(chamber.sync.sessionEnded).toBe(true));
    expect(chamber.notices.items).toEqual([{ code: "beckon_failed", message: "Beckon failed." }]);
    expect(chamber.playful.items).toEqual([]);
  });

  it("keeps the session when the server refuses the beckon for another reason", async () => {
    const { server, chamber } = await seat();
    server.answerBeckons({ status: 409, body: { error: "not_connected" } });

    chamber.beckons.send(WELL);

    await vi.waitFor(() => expect(chamber.notices.items).toHaveLength(1));
    expect(chamber.sync.sessionEnded).toBe(false);
  });

  it("shows no confirmation and one notice when the server is out of reach", async () => {
    const { server, chamber } = await seat();
    server.answerBeckons("unreachable");

    chamber.beckons.send(WELL);

    await vi.waitFor(() => expect(chamber.notices.items.map((notice) => notice.message)).toEqual(["Beckon failed."]));
    expect(chamber.playful.items).toEqual([]);
  });

  it("neither pans nor is dismissed when followed", async () => {
    const { chamber } = await seat();
    chamber.beckons.send(WELL);
    await vi.waitFor(() => expect(chamber.playful.items).toHaveLength(1));
    const view = { ...chamber.board.view };
    const own = chamber.playful.items[0] as BeckonNotice;

    chamber.beckons.follow(own, 800, 600);

    expect(chamber.board.view).toEqual(view);
    expect(chamber.playful.items).toEqual([own]);
  });

  it("is sent while edits are paused", async () => {
    const { server, chamber } = await seat();
    server.end();
    await vi.waitFor(() => expect(chamber.sync.editsPaused).toBe(true));

    chamber.beckons.send(WELL);

    await vi.waitFor(() => expect(server.beckoned).toEqual([WELL]));
    expect(chamber.notices.items).toEqual([]);
  });
});

describe("a received beckon", () => {
  async function received() {
    const context = await seat();
    context.server.send("beckon", { client_id: "bob", name: "Bob", target: { id: "ghost", x: 380, y: 290, w: 40, h: 20 } });
    context.server.send("beckon", { client_id: "bob", name: "Bob", target: WELL });
    await vi.waitFor(() => expect(context.chamber.playful.items).toHaveLength(2));

    return context;
  }

  it("pans to the sent box at the same zoom, dismissing that notice alone", async () => {
    const { chamber } = await received();
    chamber.board.changeView((view) => void (view.zoom = 1.5));
    const [ghost, well] = chamber.playful.items as BeckonNotice[];

    chamber.beckons.follow(ghost!, 800, 600);

    const scale = 1.5 * PX_PER_UNIT;
    expect(chamber.board.view).toEqual({ x: 400 - 400 * scale, y: 300 - 300 * scale, zoom: 1.5 });
    expect(chamber.playful.items).toEqual([well]);
    expect(chamber.beckons.lights).toHaveLength(2);
  });

  it("goes with its light after six seconds", async () => {
    const { time, chamber } = await received();

    time.advance(NOTICE_MS - 1);
    expect(chamber.playful.items).toHaveLength(2);
    expect(chamber.beckons.lights).toHaveLength(2);

    time.advance(1);
    expect(chamber.playful.items).toEqual([]);
    expect(chamber.beckons.lights).toEqual([]);
  });

  it("keeps the lights' timers when its notice is dismissed", async () => {
    const { time, chamber } = await received();

    chamber.beckons.follow(chamber.playful.items[0] as BeckonNotice, 800, 600);
    time.advance(NOTICE_MS);

    expect(chamber.beckons.lights).toEqual([]);
    expect(chamber.playful.items).toEqual([]);
  });
});

describe("beckon lights and notices", () => {
  it("each go on their own timer", () => {
    const time = fakeTime();
    const beckons = new Beckons({
      sync: { model: createModel(), beckon: async () => true },
      board: { shown: new Map(), changeView: () => {} },
      playful: new Notices<PlayfulNotice>(time.timer),
      timer: time.timer,
      clock: time.clock,
    });

    beckons.light("Bob", { x: 1, y: 2, w: 0, h: 0 }, false, new Map());
    time.advance(1000);
    beckons.light("Bob", { x: 3, y: 4, w: 0, h: 0 }, false, new Map());
    time.advance(NOTICE_MS - 1000);

    expect(beckons.lights).toEqual([{ name: "Bob", target: { x: 3, y: 4, w: 0, h: 0 }, own: false, since: 1000 }]);
  });

  it("dismisses one notice, ending its expiry alone", () => {
    const time = fakeTime();
    const notices = new Notices<{ text: string }>(time.timer);
    const first = { text: "a" };
    const second = { text: "b" };
    notices.add(first);
    notices.add(second);

    notices.dismiss(first);
    expect(notices.items).toEqual([second]);

    time.advance(NOTICE_MS);
    expect(notices.items).toEqual([]);
  });
});
