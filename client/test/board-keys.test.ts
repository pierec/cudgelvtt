import { describe, expect, it } from "vitest";

import { keyDown } from "../src/board/keys";
import type { BoardKeyState, KeyPress } from "../src/board/keys";

function press(overrides: Partial<KeyPress>): KeyPress {
  return { code: "", key: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, inTextEntry: false, inSpaceControl: false, inNotePage: false, ...overrides };
}

const idle = { dismissible: false, mode: null, noteSelected: false, noteFocusPending: false };

function commandOf(pressed: KeyPress, state: BoardKeyState): string | null {
  return keyDown(pressed, state).action?.command ?? null;
}

describe("keyDown", () => {
  it("holds Space for panning on the board but not on a control it presses", () => {
    expect(keyDown(press({ code: "Space", key: " " }), idle)).toEqual({ action: { command: "hold-space" }, preventDefault: true });
    expect(keyDown(press({ code: "Space", key: " ", inSpaceControl: true }), idle)).toEqual({ action: null, preventDefault: false });
  });

  it("finishes or abandons the polygon being drawn with Enter or Esc, outside text fields", () => {
    const drawing = { dismissible: false, mode: { confirms: true }, noteSelected: false, noteFocusPending: false };

    expect(keyDown(press({ key: "Enter" }), drawing)).toEqual({ action: { command: "confirm-mode" }, preventDefault: true });
    expect(keyDown(press({ key: "Escape" }), drawing)).toEqual({ action: { command: "cancel-mode" }, preventDefault: true });
    expect(commandOf(press({ key: "Enter", inTextEntry: true }), drawing)).toBeNull();
    expect(commandOf(press({ key: "Enter" }), idle)).toBeNull();
  });

  it("edits the selected note's text with Enter, unless a polygon is being drawn or a control keeps the key", () => {
    const noted = { ...idle, noteSelected: true };

    expect(keyDown(press({ key: "Enter" }), noted)).toEqual({ action: { command: "edit-note" }, preventDefault: true });
    expect(commandOf(press({ key: "Enter" }), { ...noted, mode: { confirms: true } })).toBe("confirm-mode");
    expect(commandOf(press({ key: "Enter", inTextEntry: true, inSpaceControl: true }), noted)).toBeNull();
    expect(commandOf(press({ key: "Enter", inSpaceControl: true }), noted)).toBeNull();
  });

  it("cancels pending note focus with Esc instead of clearing the selection", () => {
    const pending = { ...idle, noteFocusPending: true };

    expect(keyDown(press({ key: "Escape" }), pending)).toEqual({ action: { command: "skip-note-edit" }, preventDefault: true });
    expect(commandOf(press({ key: "Escape", inTextEntry: true }), pending)).toBeNull();
    expect(commandOf(press({ key: "Escape", inNotePage: true }), pending)).toBe("skip-note-edit");
    expect(commandOf(press({ key: "Escape" }), { ...pending, mode: { confirms: true } })).toBe("cancel-mode");
  });

  it("clears the selection on a new idle Esc press, unless the note page or a text field has focus", () => {
    expect(keyDown(press({ key: "Escape" }), idle)).toEqual({ action: { command: "clear-selection" }, preventDefault: true });
    expect(commandOf(press({ key: "Escape", inTextEntry: true }), idle)).toBeNull();
    expect(commandOf(press({ key: "Escape", inNotePage: true }), idle)).toBeNull();
    expect(commandOf(press({ key: "Escape", repeat: true }), idle)).toBeNull();
  });

  it("dismisses what is open with Esc and does nothing else, keeping a pending note focus, a mode and the selection", () => {
    const open = { ...idle, dismissible: true };

    expect(keyDown(press({ key: "Escape" }), open)).toEqual({ action: { command: "dismiss" }, preventDefault: true });
    expect(commandOf(press({ key: "Escape" }), { ...open, noteFocusPending: true })).toBe("dismiss");
    expect(commandOf(press({ key: "Escape" }), { ...open, mode: { confirms: true } })).toBe("dismiss");
    expect(commandOf(press({ key: "Escape", inNotePage: true }), { ...open, noteFocusPending: true })).toBe("dismiss");
  });

  it("leaves what is open to a text field's Esc", () => {
    expect(commandOf(press({ key: "Escape", inTextEntry: true }), { ...idle, dismissible: true })).toBeNull();
  });

  it("ignores every repeated keydown of a held Esc", () => {
    const states = [
      { ...idle, dismissible: true },
      { ...idle, mode: { confirms: true } },
      { ...idle, mode: { confirms: false } },
      { ...idle, noteFocusPending: true },
      idle,
    ];

    for (const state of states) {
      expect(commandOf(press({ key: "Escape", repeat: true }), state)).toBeNull();
    }
  });

  it("deletes the selection with Del once per press, never from a text field", () => {
    expect(keyDown(press({ key: "Delete" }), idle)).toEqual({ action: { command: "delete" }, preventDefault: false });
    expect(commandOf(press({ key: "Delete", repeat: true }), idle)).toBeNull();
    expect(commandOf(press({ key: "Delete", inTextEntry: true }), idle)).toBeNull();
  });

  it("deletes with Backspace, preventing the browser's own use of it", () => {
    expect(keyDown(press({ key: "Backspace" }), idle)).toEqual({ action: { command: "delete" }, preventDefault: true });
    expect(commandOf(press({ key: "Backspace", inTextEntry: true }), idle)).toBeNull();
  });

  it("toggles snapping with X, unless typed, held or modified", () => {
    expect(keyDown(press({ code: "KeyX", key: "x" }), idle)).toEqual({ action: { command: "toggle-snapping" }, preventDefault: true });
    expect(commandOf(press({ code: "KeyX", key: "x", ctrlKey: true }), idle)).toBeNull();
    expect(commandOf(press({ code: "KeyX", key: "x", repeat: true }), idle)).toBeNull();
    expect(commandOf(press({ code: "KeyX", key: "x", inTextEntry: true }), idle)).toBeNull();
  });

  it("chooses a tool with its key, with or without Shift", () => {
    expect(keyDown(press({ code: "KeyQ", key: "q" }), idle)).toEqual({ action: { command: "choose-tool", tool: "poi" }, preventDefault: true });
    expect(keyDown(press({ code: "Digit1", key: "1", shiftKey: true }), idle).action).toEqual({ command: "choose-tool", tool: "pan" });
    expect(keyDown(press({ code: "KeyE", key: "e" }), idle).action).toEqual({ command: "choose-tool", tool: "line" });
    expect(keyDown(press({ code: "KeyA", key: "q" }), idle).action).toEqual({ command: "choose-tool", tool: "beckon" });
  });

  it("leaves a tool key with Ctrl, Cmd or Alt, a repeat, or a text field alone", () => {
    expect(commandOf(press({ code: "KeyQ", key: "q", ctrlKey: true }), idle)).toBeNull();
    expect(commandOf(press({ code: "KeyQ", key: "q", metaKey: true }), idle)).toBeNull();
    expect(commandOf(press({ code: "KeyQ", key: "q", altKey: true }), idle)).toBeNull();
    expect(commandOf(press({ code: "KeyQ", key: "q", repeat: true }), idle)).toBeNull();
    expect(commandOf(press({ code: "KeyQ", key: "q", inTextEntry: true }), idle)).toBeNull();
  });

  it("finishes the polygon with Shift+Enter", () => {
    expect(commandOf(press({ key: "Enter", shiftKey: true }), { dismissible: false, mode: { confirms: true }, noteSelected: false, noteFocusPending: false })).toBe("confirm-mode");
  });

  it("undoes with Ctrl+Z or Cmd+Z and redoes with Shift, leaving text fields their own undo", () => {
    expect(keyDown(press({ key: "z", ctrlKey: true }), idle)).toEqual({ action: { command: "undo" }, preventDefault: true });
    expect(commandOf(press({ key: "z", metaKey: true }), idle)).toBe("undo");
    expect(commandOf(press({ key: "Z", ctrlKey: true, shiftKey: true }), idle)).toBe("redo");
    expect(commandOf(press({ key: "z", ctrlKey: true, altKey: true }), idle)).toBeNull();
    expect(keyDown(press({ key: "z", ctrlKey: true, inTextEntry: true }), idle)).toEqual({ action: null, preventDefault: false });
    expect(commandOf(press({ key: "z" }), idle)).toBeNull();
  });

  it("leaves Ctrl+C and Ctrl+V to the browser's copy and paste events", () => {
    expect(keyDown(press({ code: "KeyC", key: "c", ctrlKey: true }), idle)).toEqual({ action: null, preventDefault: false });
    expect(keyDown(press({ code: "KeyV", key: "v", metaKey: true }), idle)).toEqual({ action: null, preventDefault: false });
  });

  it("leaves Ctrl+C and Ctrl+V to a text field", () => {
    expect(commandOf(press({ code: "KeyC", key: "c", ctrlKey: true, inTextEntry: true }), idle)).toBeNull();
    expect(commandOf(press({ code: "KeyV", key: "v", ctrlKey: true, inTextEntry: true }), idle)).toBeNull();
  });

  it("duplicates with Ctrl+D or Cmd+D, keeping the browser's bookmark shortcut from firing", () => {
    expect(keyDown(press({ code: "KeyD", key: "d", ctrlKey: true }), idle)).toEqual({ action: { command: "duplicate" }, preventDefault: true });
    expect(commandOf(press({ code: "KeyD", key: "d", metaKey: true }), idle)).toBe("duplicate");
  });

  it("leaves Ctrl+D to text fields, held repeats and polygons being drawn", () => {
    expect(keyDown(press({ code: "KeyD", key: "d", ctrlKey: true, inTextEntry: true }), idle)).toEqual({ action: null, preventDefault: false });
    expect(keyDown(press({ code: "KeyD", key: "d", ctrlKey: true, repeat: true }), idle)).toEqual({ action: null, preventDefault: true });
    expect(keyDown(press({ code: "KeyD", key: "d", ctrlKey: true }), { ...idle, mode: { confirms: true } })).toEqual({ action: null, preventDefault: true });
  });

  it("duplicates only on an unmodified Ctrl+D press", () => {
    expect(commandOf(press({ code: "KeyD", key: "d" }), idle)).toBeNull();
    expect(commandOf(press({ code: "KeyD", key: "d", ctrlKey: true, altKey: true }), idle)).toBeNull();
    expect(commandOf(press({ code: "KeyD", key: "d", ctrlKey: true, shiftKey: true }), idle)).toBeNull();
  });
});
