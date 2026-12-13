import { describe, expect, it } from "vitest";

import { keyDown } from "../src/board/keys";
import type { KeyPress } from "../src/board/keys";

function press(overrides: Partial<KeyPress>): KeyPress {
  return { code: "KeyZ", key: "z", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, inTextEntry: false, inSpaceControl: false, inNotePage: false, ...overrides };
}

const idle = { dismissible: false, mode: null, noteSelected: false, noteFocusPending: false };

describe("the ruler key", () => {
  it("chooses the ruler by key position, bare and unheld", () => {
    expect(keyDown(press({}), idle)).toEqual({ command: "choose-tool", tool: "ruler", preventDefault: true });
  });

  it("leaves modified, held and text-field presses alone", () => {
    for (const overrides of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { repeat: true }, { inTextEntry: true }]) {
      expect(keyDown(press(overrides), idle).command).not.toBe("choose-tool");
    }
  });

  it("leaves Enter to the selected note and Ctrl+D to duplicating while measuring", () => {
    const measuring = { ...idle, mode: { confirms: false }, noteSelected: true };

    expect(keyDown(press({ key: "Enter", code: "Enter" }), measuring).command).toBe("edit-note");
    expect(keyDown(press({ key: "d", code: "KeyD", ctrlKey: true }), measuring).command).toBe("duplicate");
  });

  it("cancels the measurement on Esc, but not in a text field", () => {
    const measuring = { ...idle, mode: { confirms: false } };

    expect(keyDown(press({ key: "Escape", code: "Escape" }), measuring)).toEqual({ command: "cancel-mode", preventDefault: true });
    expect(keyDown(press({ key: "Escape", code: "Escape", inTextEntry: true }), measuring).command).toBeNull();
    expect(keyDown(press({ key: "Escape", code: "Escape" }), idle).command).toBe("clear-selection");
  });
});
