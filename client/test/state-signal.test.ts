import { describe, expect, it } from "vitest";

import { createSignal } from "../src/state/signal";

describe("signal", () => {
  it("calls every listener with the emitted value, in the order they subscribed", () => {
    const signal = createSignal<number>();
    const heard: string[] = [];

    signal.on((value) => heard.push(`a${value}`));
    signal.on((value) => heard.push(`b${value}`));
    signal.emit(1);

    expect(heard).toEqual(["a1", "b1"]);
  });

  it("stops calling a listener once it unsubscribes", () => {
    const signal = createSignal<number>();
    const heard: number[] = [];

    const unsubscribe = signal.on((value) => heard.push(value));
    signal.emit(1);
    unsubscribe();
    signal.emit(2);

    expect(heard).toEqual([1]);
  });

  it("keeps the other subscriptions of the same listener", () => {
    const signal = createSignal<number>();
    const heard: number[] = [];
    const listener = (value: number): void => void heard.push(value);

    const first = signal.on(listener);
    signal.on(listener);
    first();
    signal.emit(1);

    expect(heard).toEqual([1]);
  });

  it("lets a listener unsubscribe while the signal emits", () => {
    const signal = createSignal<number>();
    const heard: string[] = [];

    const unsubscribe = signal.on(() => {
      heard.push("once");
      unsubscribe();
    });
    signal.on(() => heard.push("always"));
    signal.emit(1);
    signal.emit(2);

    expect(heard).toEqual(["once", "always", "always"]);
  });

  it("lets a listener emit again, reaching every listener for each value", () => {
    const signal = createSignal<number>();
    const heard: string[] = [];

    signal.on((value) => {
      heard.push(`a${value}`);
      if (value === 1) {
        signal.emit(2);
      }
    });
    signal.on((value) => heard.push(`b${value}`));
    signal.emit(1);

    expect(heard).toEqual(["a1", "a2", "b2", "b1"]);
  });

  it("does not call a listener subscribed during the emit until the next one", () => {
    const signal = createSignal<number>();
    const heard: number[] = [];

    signal.on(() => {
      signal.on((value) => heard.push(value));
    });
    signal.emit(1);

    expect(heard).toEqual([]);
  });
});
