// What a key pressed on the board does, apart from where it was pressed.

import type { Tool } from "../tools/context";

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
  // The note editor keeps its selection even when focus moves to another control on its page.
  inNotePage: boolean;
}

export const TOOL_KEYS: readonly { tool: Tool; code: string; label: string }[] = [
  { tool: "pan", code: "Digit1", label: "1" },
  { tool: "select", code: "Digit2", label: "2" },
  { tool: "room", code: "Digit3", label: "3" },
  { tool: "hex", code: "Digit4", label: "4" },
  { tool: "poi", code: "KeyQ", label: "Q" },
  { tool: "note", code: "KeyW", label: "W" },
  { tool: "line", code: "KeyE", label: "E" },
  { tool: "frame", code: "KeyR", label: "R" },
  { tool: "beckon", code: "KeyA", label: "A" },
  { tool: "ruler", code: "KeyZ", label: "Z" },
];

export const SNAP_KEY = { code: "KeyX", label: "X" } as const;

export function toolLabel(tool: Tool): string {
  return tool === "poi" ? "POI" : tool;
}

// The shortcuts the help lists ([UI-35b]) besides the tool keys, each with the keys that do it.
export const BOARD_SHORTCUTS: readonly { keys: readonly string[]; action: string }[] = [
  { keys: [SNAP_KEY.label], action: "snap to grid" },
  { keys: ["Space-drag", "middle-drag", "right-drag"], action: "pan the view" },
  { keys: ["wheel"], action: "zoom" },
  { keys: ["Delete", "Backspace"], action: "delete the selection" },
  { keys: ["Shift"], action: "hold to keep the tool after placing or selecting" },
  { keys: ["Enter"], action: "finish the polygon being drawn" },
  { keys: ["Esc"], action: "abandon the polygon being drawn" },
  { keys: ["Esc"], action: "cancel the ruler measurement" },
  { keys: ["Enter"], action: "open the note page" },
  { keys: ["Esc"], action: "finish editing the note" },
  { keys: ["Esc"], action: "clear the selection" },
  { keys: ["Ctrl/Cmd+Z"], action: "undo" },
  { keys: ["Ctrl/Cmd+Shift+Z"], action: "redo" },
  { keys: ["Ctrl/Cmd+C"], action: "copy the selection" },
  { keys: ["Ctrl/Cmd+V"], action: "paste at the pointer" },
  { keys: ["Ctrl/Cmd+D"], action: "duplicate" },
];

export interface BoardKeyState {
  drawing: boolean;
  tool: string;
  // One note is selected, and nothing else.
  noteSelected: boolean;
  // A note's text field is to take the focus once its page shows.
  noteFocusPending: boolean;
  // The ruler holds a measurement the pointer is completing.
  measuring?: boolean;
}

export type KeyCommand = "hold-space" | "finish-polygon" | "abandon-polygon" | "cancel-ruler" | "edit-note" | "skip-note-edit" | "clear-selection" | "choose-tool" | "toggle-snapping" | "delete" | "undo" | "redo" | "duplicate";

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

  if (press.key === "Escape" && !press.inTextEntry) {
    if (state.measuring) {
      return { command: "cancel-ruler", preventDefault: true };
    }

    if (state.noteFocusPending) {
      return { command: "skip-note-edit", preventDefault: true };
    }

    if (!press.inNotePage && !press.repeat) {
      return { command: "clear-selection", preventDefault: true };
    }
  }

  if (press.key === "Enter" && state.noteSelected && !state.drawing && !press.inSpaceControl) {
    return { command: "edit-note", preventDefault: true };
  }

  if ((press.key === "Delete" || press.key === "Backspace") && !press.repeat && !press.inTextEntry) {
    return { command: "delete", preventDefault: press.key === "Backspace" };
  }

  const chosen = TOOL_KEYS.find((entry) => entry.code === press.code);
  if (chosen && !press.ctrlKey && !press.metaKey && !press.altKey && !(chosen.tool === "ruler" && press.shiftKey) && !press.repeat && !press.inTextEntry) {
    return { command: "choose-tool", tool: chosen.tool, preventDefault: true };
  }

  if (press.code === SNAP_KEY.code && !press.ctrlKey && !press.metaKey && !press.altKey && !press.repeat && !press.inTextEntry) {
    return { command: "toggle-snapping", preventDefault: true };
  }

  if (isHistoryShortcut(press) && !press.inTextEntry) {
    return { command: press.shiftKey ? "redo" : "undo", preventDefault: true };
  }

  if (isDuplicateShortcut(press)) {
    if (press.inTextEntry) {
      return NOTHING;
    }

    return { command: press.repeat || state.drawing ? null : "duplicate", preventDefault: true };
  }

  return NOTHING;
}

// Ctrl+Z or Cmd+Z, with Shift for redo ([UNDO-13]); in a text field it is left to the field ([UNDO-13b]).
function isHistoryShortcut(press: KeyPress): boolean {
  return (press.ctrlKey || press.metaKey) && !press.altKey && press.key.toLowerCase() === "z";
}

// Ctrl+D or Cmd+D duplicates the selection, never a held repeat or a key meant for text or a polygon ([UI-48],
// [UI-48g]); the browser's bookmark shortcut is always kept from firing off the board.
function isDuplicateShortcut(press: KeyPress): boolean {
  return (press.ctrlKey || press.metaKey) && !press.altKey && !press.shiftKey && press.key.toLowerCase() === "d";
}
