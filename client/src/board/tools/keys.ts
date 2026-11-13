// What a key pressed on the board does, apart from where it was pressed.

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

export interface BoardKeyState {
  drawing: boolean;
  tool: string;
}

export type KeyCommand = "hold-space" | "finish-polygon" | "abandon-polygon" | "drop-style" | "delete" | "undo" | "redo";

export interface KeyAction {
  command: KeyCommand | null;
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

  if (press.key === "Delete" && !press.repeat && !press.inTextEntry) {
    return { command: "delete", preventDefault: false };
  }

  if (isHistoryShortcut(press) && !press.inTextEntry) {
    return { command: press.shiftKey ? "redo" : "undo", preventDefault: true };
  }

  return NOTHING;
}

// Ctrl+Z or Cmd+Z, with Shift for redo ([UNDO-13]); in a text field it is left to the field ([UNDO-13b]).
function isHistoryShortcut(press: KeyPress): boolean {
  return (press.ctrlKey || press.metaKey) && !press.altKey && press.key.toLowerCase() === "z";
}
