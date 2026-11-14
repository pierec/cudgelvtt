// What a key pressed on the board does, apart from where it was pressed.

import type { Tool } from "../../state/board.svelte";

export interface KeyPress {
  code: string;
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  // The key went to a text field, which keeps its own keys.
  inTextEntry: boolean;
  // The key went to a control that Space presses, so Space does not mean pan there.
  inSpaceControl: boolean;
}

export const TOOL_KEYS: readonly { tool: Tool; code: string; label: string }[] = [
  { tool: "pan", code: "Digit1", label: "1" },
  { tool: "select", code: "Digit2", label: "2" },
  { tool: "room", code: "Digit3", label: "3" },
  { tool: "poi", code: "KeyQ", label: "Q" },
  { tool: "note", code: "KeyW", label: "W" },
  { tool: "line", code: "KeyE", label: "E" },
];

export function toolLabel(tool: Tool): string {
  return tool === "poi" ? "POI" : tool;
}

// The shortcuts the help lists ([UI-35b]) besides the tool keys, each with the keys that do it.
export const BOARD_SHORTCUTS: readonly { keys: readonly string[]; action: string }[] = [
  { keys: ["Space-drag", "middle-drag", "right-drag"], action: "pan the view" },
  { keys: ["wheel"], action: "zoom" },
  { keys: ["Delete", "Backspace"], action: "delete the selection" },
  { keys: ["Shift"], action: "hold to keep the tool after placing or selecting" },
  { keys: ["Enter"], action: "finish the polygon being drawn" },
  { keys: ["Esc"], action: "abandon the polygon being drawn" },
  { keys: ["Esc"], action: "drop the picked-up style" },
  { keys: ["Ctrl/Cmd+Z"], action: "undo" },
  { keys: ["Ctrl/Cmd+Shift+Z"], action: "redo" },
  { keys: ["Ctrl/Cmd+C"], action: "copy the selected object" },
  { keys: ["Ctrl/Cmd+V"], action: "paste at the pointer" },
];

export interface BoardKeyState {
  drawing: boolean;
  tool: string;
}

export type KeyCommand = "hold-space" | "finish-polygon" | "abandon-polygon" | "drop-style" | "choose-tool" | "delete" | "undo" | "redo" | "copy" | "paste";

export interface KeyAction {
  command: KeyCommand | null;
  tool?: Tool;
  preventDefault: boolean;
}

const NOTHING: KeyAction = { command: null, preventDefault: false };

export function keyDown(press: KeyPress, state: BoardKeyState): KeyAction {
  if (press.code === "Space") {
    return press.inSpaceControl ? NOTHING : { command: "hold-space", preventDefault: true };
  }

  if (state.drawing && (press.key === "Enter" || press.key === "Escape") && !press.inTextEntry) {
    return { command: press.key === "Enter" ? "finish-polygon" : "abandon-polygon", preventDefault: true };
  }

  if (press.key === "Escape" && state.tool === "paintbrush") {
    return { command: "drop-style", preventDefault: false };
  }

  if ((press.key === "Delete" || press.key === "Backspace") && !press.repeat && !press.inTextEntry) {
    return { command: "delete", preventDefault: press.key === "Backspace" };
  }

  const chosen = TOOL_KEYS.find((entry) => entry.code === press.code);
  if (chosen && !press.ctrlKey && !press.metaKey && !press.altKey && !press.repeat && !press.inTextEntry) {
    return { command: "choose-tool", tool: chosen.tool, preventDefault: true };
  }

  if (isHistoryShortcut(press) && !press.inTextEntry) {
    return { command: press.shiftKey ? "redo" : "undo", preventDefault: true };
  }

  const clipboard = clipboardCommand(press);
  if (clipboard && !press.repeat && !press.inTextEntry) {
    return { command: clipboard, preventDefault: false };
  }

  return NOTHING;
}

// Ctrl/Cmd+C copies and Ctrl/Cmd+V pastes an object ([UI-34], [UI-34d]); in a text field they are left to the field
// ([UI-34l]).
function clipboardCommand(press: KeyPress): KeyCommand | null {
  if (!(press.ctrlKey || press.metaKey) || press.altKey || press.shiftKey) {
    return null;
  }

  const key = press.key.toLowerCase();

  return key === "c" ? "copy" : key === "v" ? "paste" : null;
}

// Ctrl+Z or Cmd+Z, with Shift for redo ([UNDO-13]); in a text field it is left to the field ([UNDO-13b]).
function isHistoryShortcut(press: KeyPress): boolean {
  return (press.ctrlKey || press.metaKey) && !press.altKey && press.key.toLowerCase() === "z";
}
