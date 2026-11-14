import { describe, expect, it } from "vitest";

import { keyDown } from "../src/board/tools/keys";
import type { KeyPress } from "../src/board/tools/keys";

function press(overrides: Partial<KeyPress>): KeyPress {
  return { code: "", key: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, inTextEntry: false, inSpaceControl: false, ...overrides };
}

const idle = { drawing: false, tool: "select" };

describe("keyDown", () => {
  it("holds Space for panning on the board but not on a control it presses", () => {
    expect(keyDown(press({ code: "Space", key: " " }), idle)).toEqual({ command: "hold-space", preventDefault: true });
    expect(keyDown(press({ code: "Space", key: " ", inSpaceControl: true }), idle)).toEqual({ command: null, preventDefault: false });
  });

  it("finishes or abandons the polygon being drawn with Enter or Esc, outside text fields", () => {
    const drawing = { drawing: true, tool: "room" };

    expect(keyDown(press({ key: "Enter" }), drawing)).toEqual({ command: "finish-polygon", preventDefault: true });
    expect(keyDown(press({ key: "Escape" }), drawing)).toEqual({ command: "abandon-polygon", preventDefault: true });
    expect(keyDown(press({ key: "Enter", inTextEntry: true }), drawing).command).toBeNull();
    expect(keyDown(press({ key: "Enter" }), idle).command).toBeNull();
  });

  it("drops the picked-up style with Esc under the paintbrush", () => {
    expect(keyDown(press({ key: "Escape" }), { drawing: false, tool: "paintbrush" }).command).toBe("drop-style");
    expect(keyDown(press({ key: "Escape" }), idle).command).toBeNull();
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

  it("chooses a tool with its key, with or without Shift", () => {
    expect(keyDown(press({ code: "KeyQ", key: "q" }), idle)).toEqual({ command: "choose-tool", tool: "poi", preventDefault: true });
    expect(keyDown(press({ code: "Digit1", key: "1", shiftKey: true }), idle).tool).toBe("pan");
    expect(keyDown(press({ code: "KeyE", key: "e" }), idle).tool).toBe("line");
  });

  it("leaves a tool key with Ctrl, Cmd or Alt, a repeat, or a text field alone", () => {
    expect(keyDown(press({ code: "KeyQ", key: "q", ctrlKey: true }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyQ", key: "q", metaKey: true }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyQ", key: "q", altKey: true }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyQ", key: "q", repeat: true }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyQ", key: "q", inTextEntry: true }), idle).command).toBeNull();
  });

  it("finishes the polygon with Shift+Enter", () => {
    expect(keyDown(press({ key: "Enter", shiftKey: true }), { drawing: true, tool: "room" }).command).toBe("finish-polygon");
  });

  it("undoes with Ctrl+Z or Cmd+Z and redoes with Shift, leaving text fields their own undo", () => {
    expect(keyDown(press({ key: "z", ctrlKey: true }), idle)).toEqual({ command: "undo", preventDefault: true });
    expect(keyDown(press({ key: "z", metaKey: true }), idle).command).toBe("undo");
    expect(keyDown(press({ key: "Z", ctrlKey: true, shiftKey: true }), idle).command).toBe("redo");
    expect(keyDown(press({ key: "z", ctrlKey: true, altKey: true }), idle).command).toBeNull();
    expect(keyDown(press({ key: "z", ctrlKey: true, inTextEntry: true }), idle)).toEqual({ command: null, preventDefault: false });
    expect(keyDown(press({ key: "z" }), idle).command).toBeNull();
  });

  it("copies and pastes with Ctrl or Cmd, leaving the key to the page until the board acts on it", () => {
    expect(keyDown(press({ code: "KeyC", key: "c", ctrlKey: true }), idle)).toEqual({ command: "copy", preventDefault: false });
    expect(keyDown(press({ code: "KeyV", key: "v", metaKey: true }), idle)).toEqual({ command: "paste", preventDefault: false });
    expect(keyDown(press({ code: "KeyV", key: "v" }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyV", key: "v", ctrlKey: true, shiftKey: true }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyV", key: "v", ctrlKey: true, repeat: true }), idle).command).toBeNull();
  });

  it("leaves Ctrl+C and Ctrl+V to a text field", () => {
    expect(keyDown(press({ code: "KeyC", key: "c", ctrlKey: true, inTextEntry: true }), idle).command).toBeNull();
    expect(keyDown(press({ code: "KeyV", key: "v", ctrlKey: true, inTextEntry: true }), idle).command).toBeNull();
  });
});
