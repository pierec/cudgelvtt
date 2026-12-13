import { describe, expect, it } from "vitest";

import { Dismissals, Dismissible } from "../src/state/dismissals.svelte";

describe("Dismissible", () => {
  it("is on the dismiss list only while it is open", () => {
    const dismissals = new Dismissals();
    const roster = new Dismissible(dismissals);

    expect(dismissals.empty).toBe(true);

    roster.show();
    expect(roster.open).toBe(true);
    expect(dismissals.empty).toBe(false);

    roster.hide();
    expect(roster.open).toBe(false);
    expect(dismissals.empty).toBe(true);
  });

  it("leaves the dismiss list however it closes", () => {
    const dismissals = new Dismissals();
    const roster = new Dismissible(dismissals);

    roster.toggle();
    roster.toggle();
    expect(dismissals.empty).toBe(true);

    roster.show();
    dismissals.dismissLatest();
    expect(roster.open).toBe(false);
    expect(dismissals.empty).toBe(true);
  });

  it("is on the dismiss list once, however often it is shown", () => {
    const dismissals = new Dismissals();
    const roster = new Dismissible(dismissals);

    roster.show();
    roster.show();
    roster.hide();

    expect(dismissals.empty).toBe(true);
  });
});

describe("Dismissals", () => {
  it("dismisses the latest opened first, one per call", () => {
    const dismissals = new Dismissals();
    const first = new Dismissible(dismissals);
    const second = new Dismissible(dismissals);

    first.show();
    second.show();
    dismissals.dismissLatest();

    expect(second.open).toBe(false);
    expect(first.open).toBe(true);

    dismissals.dismissLatest();
    expect(first.open).toBe(false);
    expect(dismissals.empty).toBe(true);
  });

  it("does nothing when nothing is open", () => {
    const dismissals = new Dismissals();

    dismissals.dismissLatest();

    expect(dismissals.empty).toBe(true);
  });
});
