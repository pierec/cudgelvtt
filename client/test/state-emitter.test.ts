import { describe, expect, it } from "vitest";

import { createEmitter } from "../src/state/emitter";

describe("emitter", () => {
  it("calls every listener with the emitted value, in the order they subscribed", () => {
    const emitter = createEmitter<number>();
    const heard: string[] = [];

    emitter.on((value) => heard.push(`a${value}`));
    emitter.on((value) => heard.push(`b${value}`));
    emitter.emit(1);

    expect(heard).toEqual(["a1", "b1"]);
  });

  it("stops calling a listener once it unsubscribes", () => {
    const emitter = createEmitter<number>();
    const heard: number[] = [];

    const unsubscribe = emitter.on((value) => heard.push(value));
    emitter.emit(1);
    unsubscribe();
    emitter.emit(2);

    expect(heard).toEqual([1]);
  });

  it("keeps the other subscriptions of the same listener", () => {
    const emitter = createEmitter<number>();
    const heard: number[] = [];
    const listener = (value: number): void => void heard.push(value);

    const first = emitter.on(listener);
    emitter.on(listener);
    first();
    emitter.emit(1);

    expect(heard).toEqual([1]);
  });

  it("lets a listener unsubscribe while the emitter emits", () => {
    const emitter = createEmitter<number>();
    const heard: string[] = [];

    const unsubscribe = emitter.on(() => {
      heard.push("once");
      unsubscribe();
    });
    emitter.on(() => heard.push("always"));
    emitter.emit(1);
    emitter.emit(2);

    expect(heard).toEqual(["once", "always", "always"]);
  });

  it("lets a listener emit again, reaching every listener for each value", () => {
    const emitter = createEmitter<number>();
    const heard: string[] = [];

    emitter.on((value) => {
      heard.push(`a${value}`);
      if (value === 1) {
        emitter.emit(2);
      }
    });
    emitter.on((value) => heard.push(`b${value}`));
    emitter.emit(1);

    expect(heard).toEqual(["a1", "a2", "b2", "b1"]);
  });

  it("does not call a listener subscribed during the emit until the next one", () => {
    const emitter = createEmitter<number>();
    const heard: number[] = [];

    emitter.on(() => {
      emitter.on((value) => heard.push(value));
    });
    emitter.emit(1);

    expect(heard).toEqual([]);
  });
});
