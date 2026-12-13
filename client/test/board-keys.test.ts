import { describe, expect, it } from "vitest";

import { keyDown } from "../src/board/keys";
import type { KeyPress } from "../src/board/keys";

function press(overrides: Partial<KeyPress>): KeyPress {
  return { code: "", key: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, inTextEntry: false, inSpaceControl: false, inNotePage: false, ...overrides };
}

const idle = { dismissible: false, mode: null, noteSelected: false, noteFocusPending: false };

describe("keyDown", () => {
  it("holds Space for panning on the board but not on a control it presses", () => {
    expect(keyDown(press({ code: "Space", key: " " }), idle)).toEqual({ command: "hold-space", preventDefault: true });
    expect(keyDown(press({ code: "Space", key: " ", inSpaceControl: true }), idle)).toEqual({ command: null, preventDefault: false });
  });

  it("finishes or abandons the polygon being drawn with Enter or Esc, outside text fields", () => {
    const drawing = { dismissible: false, mode: { confirms: true }, noteSelected: false, noteFocusPending: false };

    expect(keyDown(press({ key: "Enter" }), drawing)).toEqual({ command: "confirm-mode", preventDefault: true });
    expect(keyDown(press({ key: "Escape" }), drawing)).toEqual({ command: "cancel-mode", preventDefault: true });
    expect(keyDown(press({ key: "Enter", inTextEntry: true }), drawing).command).toBeNull();
    expect(keyDown(press({ key: "Enter" }), idle).command).toBeNull();
  });

  it("edits the selected note's text with Enter, unless a polygon is being drawn or a control keeps the key", () => {
    const noted = { ...idle, noteSelected: true };

    expect(keyDown(press({ key: "Enter" }), noted)).toEqual({ command: "edit-note", preventDefault: true });
    expect(keyDown(press({ key: "Enter" }), { ...noted, mode: { confirms: true } }).command).toBe("confirm-mode");
    expect(keyDown(press({ key: "Enter", inTextEntry: true, inSpaceControl: true }), noted).command).toBeNull();
    expect(keyDown(press({ key: "Enter", inSpaceControl: true }), noted).command).toBeNull();
  });

  it("cancels pending note focus with Esc instead of clearing the selection", () => {
    const pending = { ...idle, noteFocusPending: true };

    expect(keyDown(press({ key: "Escape" }), pending)).toEqual({ command: "skip-note-edit", preventDefault: true });
    expect(keyDown(press({ key: "Escape", inTextEntry: true }), pending).command).toBeNull();
    expect(keyDown(press({ key: "Escape", inNotePage: true }), pending).command).toBe("skip-note-edit");
    expect(keyDown(press({ key: "Escape" }), { ...pending, mode: { confirms: true } }).command).toBe("cancel-mode");
  });

  it("clears the selection on a new idle Esc press, unless the note page or a text field has focus", () => {
    expect(keyDown(press({ key: "Escape" }), idle)).toEqual({ command: "clear-selection", preventDefault: true });
    expect(keyDown(press({ key: "Escape", inTextEntry: true }), idle).command).toBeNull();
    expect(keyDown(press({ key: "Escape", inNotePage: true }), idle).command).toBeNull();
    expect(keyDown(press({ key: "Escape", repeat: true }), idle).command).toBeNull();
  });

  it("dismisses what is open with Esc and does nothing else, keeping a pending note focus, a mode and the selection", () => {
    const open = { ...idle, dismissible: true };

    expect(keyDown(press({ key: "Escape" }), open)).toEqual({ command: "dismiss", preventDefault: true });
    expect(keyDown(press({ key: "Escape" }), { ...open, noteFocusPending: true }).command).toBe("dismiss");
    expect(keyDown(press({ key: "Escape" }), { ...open, mode: { confirms: true } }).command).toBe("dismiss");
    expect(keyDown(press({ key: "Escape", inNotePage: true }), { ...open, noteFocusPending: true }).command).toBe("dismiss");
  });

  it("leaves what is open to a text field's Esc", () => {
    expect(keyDown(press({ key: "Escape", inTextEntry: true }), { ...idle, dismissible: true }).command).toBeNull();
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
      expect(keyDown(press({ key: "Escape", repeat: true }), state).command).toBeNull();
    }
  });

  it("deletes the selection with Del once per press, never from a text field", () => {
    expect(keyDown(press({ key: "Delete" }), idle).command).toBe("delete");
    expect(keyDown(press({ key: "Delete", repeat: true }), idle).command).toBeNull();
    expect(keyDown(press({ key: "Delete", inTextEntry: true }), idle).command).toBeNull();
  });

  it("deletes with Backspace, preventing the browser's own use of it", () => {
    expect(keyDown(press({ key: "Backspace" }), idle)).toEqual({ command: "delete", preventDefault: true });
    expect(keyDown(press({ key: "Backspace", inTextEntry: true }), idle).command).toBeNull();
  });

  it("toggles snapping with X, unless typed, held or modified", () => {
    expect(keyDown(press({ code: "KeyX", key: "x" }), idle)).toEqual({ command: "toggle-snapping", preventDefault: true });
    expect(keyDown(press({ code: "KeyX", key: "x", ctrlKey: true }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyX", key: "x", repeat: true }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyX", key: "x", inTextEntry: true }), idle).command).toBeNull();
  });

  it("chooses a tool with its key, with or without Shift", () => {
    expect(keyDown(press({ code: "KeyQ", key: "q" }), idle)).toEqual({ command: "choose-tool", tool: "poi", preventDefault: true });
    expect(keyDown(press({ code: "Digit1", key: "1", shiftKey: true }), idle).tool).toBe("pan");
    expect(keyDown(press({ code: "KeyE", key: "e" }), idle).tool).toBe("line");
    expect(keyDown(press({ code: "KeyA", key: "q" }), idle).tool).toBe("beckon");
  });

  it("leaves a tool key with Ctrl, Cmd or Alt, a repeat, or a text field alone", () => {
    expect(keyDown(press({ code: "KeyQ", key: "q", ctrlKey: true }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyQ", key: "q", metaKey: true }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyQ", key: "q", altKey: true }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyQ", key: "q", repeat: true }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyQ", key: "q", inTextEntry: true }), idle).command).toBeNull();
  });

  it("finishes the polygon with Shift+Enter", () => {
    expect(keyDown(press({ key: "Enter", shiftKey: true }), { dismissible: false, mode: { confirms: true }, noteSelected: false, noteFocusPending: false }).command).toBe("confirm-mode");
  });

  it("undoes with Ctrl+Z or Cmd+Z and redoes with Shift, leaving text fields their own undo", () => {
    expect(keyDown(press({ key: "z", ctrlKey: true }), idle)).toEqual({ command: "undo", preventDefault: true });
    expect(keyDown(press({ key: "z", metaKey: true }), idle).command).toBe("undo");
    expect(keyDown(press({ key: "Z", ctrlKey: true, shiftKey: true }), idle).command).toBe("redo");
    expect(keyDown(press({ key: "z", ctrlKey: true, altKey: true }), idle).command).toBeNull();
    expect(keyDown(press({ key: "z", ctrlKey: true, inTextEntry: true }), idle)).toEqual({ command: null, preventDefault: false });
    expect(keyDown(press({ key: "z" }), idle).command).toBeNull();
  });

  it("leaves Ctrl+C and Ctrl+V to the browser's copy and paste events", () => {
    expect(keyDown(press({ code: "KeyC", key: "c", ctrlKey: true }), idle)).toEqual({ command: null, preventDefault: false });
    expect(keyDown(press({ code: "KeyV", key: "v", metaKey: true }), idle)).toEqual({ command: null, preventDefault: false });
  });

  it("leaves Ctrl+C and Ctrl+V to a text field", () => {
    expect(keyDown(press({ code: "KeyC", key: "c", ctrlKey: true, inTextEntry: true }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyV", key: "v", ctrlKey: true, inTextEntry: true }), idle).command).toBeNull();
  });

  it("duplicates with Ctrl+D or Cmd+D, keeping the browser's bookmark shortcut from firing", () => {
    expect(keyDown(press({ code: "KeyD", key: "d", ctrlKey: true }), idle)).toEqual({ command: "duplicate", preventDefault: true });
    expect(keyDown(press({ code: "KeyD", key: "d", metaKey: true }), idle).command).toBe("duplicate");
  });

  it("leaves Ctrl+D to text fields, held repeats and polygons being drawn", () => {
    expect(keyDown(press({ code: "KeyD", key: "d", ctrlKey: true, inTextEntry: true }), idle)).toEqual({ command: null, preventDefault: false });
    expect(keyDown(press({ code: "KeyD", key: "d", ctrlKey: true, repeat: true }), idle)).toEqual({ command: null, preventDefault: true });
    expect(keyDown(press({ code: "KeyD", key: "d", ctrlKey: true }), { ...idle, mode: { confirms: true } })).toEqual({ command: null, preventDefault: true });
  });

  it("duplicates only on an unmodified Ctrl+D press", () => {
    expect(keyDown(press({ code: "KeyD", key: "d" }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyD", key: "d", ctrlKey: true, altKey: true }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyD", key: "d", ctrlKey: true, shiftKey: true }), idle).command).toBeNull();
  });
});
