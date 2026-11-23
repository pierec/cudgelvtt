import { describe, expect, it } from "vitest";

import { NOTICE_MS, Notices } from "../src/state/notices.svelte";

function fakeTimer() {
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
    pending: () => pending.length,
    advance(ms: number) {
      now += ms;
      for (const entry of pending.filter((timed) => timed.at <= now)) {
        pending.splice(pending.indexOf(entry), 1);
        entry.run();
      }
    },
  };
}

describe("notices", () => {
  it("lists a notice once added", () => {
    const clock = fakeTimer();
    const notices = new Notices<{ text: string }>(clock.timer);

    notices.add({ text: "a" });

    expect(notices.items).toEqual([{ text: "a" }]);
  });

  it("drops a notice after its time", () => {
    const clock = fakeTimer();
    const notices = new Notices<{ text: string }>(clock.timer);
    notices.add({ text: "a" });

    clock.advance(NOTICE_MS - 1);
    expect(notices.items).toHaveLength(1);

    clock.advance(1);
    expect(notices.items).toEqual([]);
  });

  it("expires each notice on its own", () => {
    const clock = fakeTimer();
    const notices = new Notices<{ text: string }>(clock.timer);
    notices.add({ text: "a" });
    clock.advance(1000);
    notices.add({ text: "b" });

    clock.advance(NOTICE_MS - 1000);
    expect(notices.items).toEqual([{ text: "b" }]);

    clock.advance(1000);
    expect(notices.items).toEqual([]);
  });

  it("keeps a notice equal to another until its own time", () => {
    const clock = fakeTimer();
    const notices = new Notices<{ text: string }>(clock.timer);
    notices.add({ text: "same" });
    clock.advance(1000);
    notices.add({ text: "same" });

    clock.advance(NOTICE_MS - 1000);

    expect(notices.items).toHaveLength(1);
  });

  it("expires nothing more once disposed, keeping the notices shown", () => {
    const clock = fakeTimer();
    const notices = new Notices<{ text: string }>(clock.timer);
    notices.add({ text: "a" });
    notices.add({ text: "b" });

    notices.dispose();
    clock.advance(NOTICE_MS);

    expect(clock.pending()).toBe(0);
    expect(notices.items).toEqual([{ text: "a" }, { text: "b" }]);
  });
});
