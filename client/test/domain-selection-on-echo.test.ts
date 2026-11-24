import { describe, expect, it } from "vitest";

import { SelectionOnEcho } from "../src/domain/selection-on-echo";

describe("selecting on echo", () => {
  it("selects the echoed adds of the newest action, in their order", () => {
    const onEcho = new SelectionOnEcho();
    onEcho.sent(onEcho.begin(), ["c", "a"]);

    expect(onEcho.echoed(["a", "b", "c"])).toEqual(["a", "c"]);
  });

  it("selects an echoed add once only", () => {
    const onEcho = new SelectionOnEcho();
    onEcho.sent(onEcho.begin(), ["a"]);
    onEcho.echoed(["a"]);

    expect(onEcho.echoed(["a"])).toEqual([]);
  });

  it("selects nothing once the member changed the selection after the action began", () => {
    const onEcho = new SelectionOnEcho();
    const action = onEcho.begin();
    onEcho.sent(action, ["a"]);
    onEcho.memberChanged();

    expect(onEcho.echoed(["a"])).toEqual([]);
  });

  it("counts a selection change made between the action's start and its sending", () => {
    const onEcho = new SelectionOnEcho();
    const action = onEcho.begin();
    onEcho.memberChanged();
    onEcho.sent(action, ["a"]);

    expect(onEcho.echoed(["a"])).toEqual([]);
  });

  it("selects an action begun after the member's last selection change", () => {
    const onEcho = new SelectionOnEcho();
    onEcho.memberChanged();
    onEcho.sent(onEcho.begin(), ["a"]);

    expect(onEcho.echoed(["a"])).toEqual(["a"]);
  });

  it("selects nothing of an older action once a newer one was sent", () => {
    const onEcho = new SelectionOnEcho();
    onEcho.sent(onEcho.begin(), ["a"]);
    onEcho.sent(onEcho.begin(), ["b"]);

    expect(onEcho.echoed(["a"])).toEqual([]);
    expect(onEcho.echoed(["b"])).toEqual(["b"]);
  });

  it("lets a newer action sent first supersede an older one sent after it", () => {
    const onEcho = new SelectionOnEcho();
    const older = onEcho.begin();
    onEcho.sent(onEcho.begin(), ["b"]);
    onEcho.sent(older, ["a"]);

    expect(onEcho.echoed(["a"])).toEqual([]);
    expect(onEcho.echoed(["b"])).toEqual(["b"]);
  });

  it("supersedes nothing with an action begun but never sent", () => {
    const onEcho = new SelectionOnEcho();
    onEcho.sent(onEcho.begin(), ["a"]);
    onEcho.begin();

    expect(onEcho.echoed(["a"])).toEqual(["a"]);
  });

  it("selects nothing for a forgotten add", () => {
    const onEcho = new SelectionOnEcho();
    onEcho.sent(onEcho.begin(), ["a", "b"]);
    onEcho.forget(["a"]);

    expect(onEcho.echoed(["a", "b"])).toEqual(["b"]);
  });
});
