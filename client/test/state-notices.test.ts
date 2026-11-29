import { describe, expect, it } from "vitest";

import { NOTICE_MS, NoticeArrivals, Notices } from "../src/state/notices.svelte";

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

  it("numbers notices by arrival across lists that share a sequence", () => {
    const clock = fakeTimer();
    const arrivals = new NoticeArrivals();
    const refusals = new Notices<{ text: string }>(clock.timer, arrivals);
    const playful = new Notices<{ text: string }>(clock.timer, arrivals);
    const first = { text: "refused" };
    const second = { text: "joined" };
    const third = { text: "refused again" };

    refusals.add(first);
    playful.add(second);
    refusals.add(third);

    expect(refusals.arrivalOf(first)).toBeLessThan(playful.arrivalOf(second));
    expect(playful.arrivalOf(second)).toBeLessThan(refusals.arrivalOf(third));
  });

  it("keeps its own sequence unless given one", () => {
    const clock = fakeTimer();
    const one = new Notices<{ text: string }>(clock.timer);
    const other = new Notices<{ text: string }>(clock.timer);
    const a = { text: "a" };
    const b = { text: "b" };

    one.add(a);
    other.add(b);

    expect(one.arrivalOf(a)).toBe(other.arrivalOf(b));
  });
});
