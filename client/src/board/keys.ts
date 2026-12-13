// What a key pressed on the board does, apart from where it was pressed.

import { TOOL_BEHAVIORS } from "../tools/behaviors";
import { TOOLS } from "../tools/context";
import type { Tool } from "../tools/context";
import type { ToolKey } from "../tools/tool";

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

export const TOOL_KEYS: readonly (ToolKey & { tool: Tool })[] = TOOLS.map((tool) => ({ tool, ...TOOL_BEHAVIORS[tool].key }));

export const SNAP_KEY = { code: "KeyX", label: "X" } as const;

export function toolLabel(tool: Tool): string {
  return TOOL_BEHAVIORS[tool].name;
}

export interface BoardKeyState {
  // Something is open that Esc closes before anything else, such as the roster.
  dismissible: boolean;
  // A mode is under way across clicks, which Esc cancels; Enter confirms one that `confirms`, such as the polygon
  // being drawn, which also keeps Enter from the note and Ctrl+D from duplicating.
  mode: { confirms: boolean } | null;
  // One note is selected, and nothing else.
  noteSelected: boolean;
  // A note's text field is to take the focus once its page shows.
  noteFocusPending: boolean;
}

export type KeyAction =
  | { command: "hold-space" | "confirm-mode" | "dismiss" | "cancel-mode" | "edit-note" | "skip-note-edit" | "clear-selection" | "toggle-snapping" | "delete" | "undo" | "redo" | "duplicate" }
  | { command: "choose-tool"; tool: Tool };

// A row of the help ([UI-35b]): the keys, and what they do.
export interface ShortcutHelp {
  keys: readonly string[];
  does: string;
}

interface KeyBinding {
  // The key, with the modifiers held with it.
  match(press: KeyPress): boolean;
  // When the board takes the key.
  when(press: KeyPress, state: BoardKeyState): boolean;
  // Null takes the key only to keep the browser's own use of it from firing.
  action: KeyAction | null;
  // The browser's own use of the key fires as well.
  keepsDefault?: boolean;
  help?: readonly ShortcutHelp[];
}

export interface KeyOutcome {
  action: KeyAction | null;
  preventDefault: boolean;
}

function isKey(key: string): (press: KeyPress) => boolean {
  return (press) => press.key === key;
}

function unmodified(press: KeyPress): boolean {
  return !press.ctrlKey && !press.metaKey && !press.altKey;
}

function isCommandKey(press: KeyPress, letter: string): boolean {
  return (press.ctrlKey || press.metaKey) && !press.altKey && press.key.toLowerCase() === letter;
}

// A new press, not a held key's repeat, outside text fields, which keep their own keys.
function fresh(press: KeyPress): boolean {
  return !press.repeat && !press.inTextEntry;
}

function confirming(state: BoardKeyState): boolean {
  return state.mode?.confirms === true;
}

const CONFIRM_MODE = {
  match: isKey("Enter"),
  when: (press, state) => confirming(state) && !press.inTextEntry,
  action: { command: "confirm-mode" },
  help: [{ keys: ["Enter"], does: "finish the polygon being drawn" }],
} satisfies KeyBinding;

const CANCEL_MODE = {
  match: isKey("Escape"),
  when: (press, state) => fresh(press) && state.mode !== null,
  action: { command: "cancel-mode" },
  help: [
    { keys: ["Esc"], does: "abandon the polygon being drawn" },
    { keys: ["Esc"], does: "cancel the ruler measurement" },
  ],
} satisfies KeyBinding;

const CLEAR_SELECTION = {
  match: isKey("Escape"),
  when: (press) => fresh(press) && !press.inNotePage,
  action: { command: "clear-selection" },
  help: [{ keys: ["Esc"], does: "clear the selection" }],
} satisfies KeyBinding;

const EDIT_NOTE = {
  match: isKey("Enter"),
  when: (press, state) => state.noteSelected && !confirming(state) && !press.inSpaceControl,
  action: { command: "edit-note" },
  help: [{ keys: ["Enter"], does: "open the note page" }],
} satisfies KeyBinding;

const DELETE = {
  match: isKey("Delete"),
  when: fresh,
  action: { command: "delete" },
  keepsDefault: true,
  help: [{ keys: ["Delete", "Backspace"], does: "delete the selection" }],
} satisfies KeyBinding;

const CHOOSE_TOOL = TOOL_KEYS.map(
  (entry) =>
    ({
      match: (press) => press.code === entry.code && unmodified(press) && !(entry.refusesShift && press.shiftKey),
      when: fresh,
      action: { command: "choose-tool", tool: entry.tool },
      help: [{ keys: [entry.label], does: `${toolLabel(entry.tool)} tool` }],
    }) satisfies KeyBinding,
);

const TOGGLE_SNAPPING = {
  match: (press) => press.code === SNAP_KEY.code && unmodified(press),
  when: fresh,
  action: { command: "toggle-snapping" },
  help: [{ keys: [SNAP_KEY.label], does: "snap to grid" }],
} satisfies KeyBinding;

// Ctrl+Z or Cmd+Z, with Shift for redo ([UNDO-13]); in a text field it is left to the field ([UNDO-13b]).
const UNDO = {
  match: (press) => isCommandKey(press, "z") && !press.shiftKey,
  when: (press) => !press.inTextEntry,
  action: { command: "undo" },
  help: [{ keys: ["Ctrl/Cmd+Z"], does: "undo" }],
} satisfies KeyBinding;

const REDO = {
  match: (press) => isCommandKey(press, "z") && press.shiftKey,
  when: (press) => !press.inTextEntry,
  action: { command: "redo" },
  help: [{ keys: ["Ctrl/Cmd+Shift+Z"], does: "redo" }],
} satisfies KeyBinding;

// Ctrl+D or Cmd+D duplicates the selection, never a held repeat or a key meant for text or a polygon ([UI-48],
// [UI-48g]); the browser's bookmark shortcut is always kept from firing off the board.
function isDuplicateShortcut(press: KeyPress): boolean {
  return isCommandKey(press, "d") && !press.shiftKey;
}

const DUPLICATE = {
  match: isDuplicateShortcut,
  when: (press, state) => fresh(press) && !confirming(state),
  action: { command: "duplicate" },
  help: [{ keys: ["Ctrl/Cmd+D"], does: "duplicate" }],
} satisfies KeyBinding;

// What the board does with a key, in precedence: the first binding that matches the key and takes it wins.
const KEY_BINDINGS: readonly KeyBinding[] = [
  { match: (press) => press.code === "Space", when: (press) => !press.inSpaceControl, action: { command: "hold-space" } },
  CONFIRM_MODE,
  // Only the first keydown of an Esc press acts, and while something is open to dismiss, dismissing it is all it does
  // ([UI-97c], [PRES-2d]).
  { match: isKey("Escape"), when: (press, state) => fresh(press) && state.dismissible, action: { command: "dismiss" } },
  CANCEL_MODE,
  { match: isKey("Escape"), when: (press, state) => fresh(press) && state.noteFocusPending, action: { command: "skip-note-edit" } },
  CLEAR_SELECTION,
  EDIT_NOTE,
  DELETE,
  { match: isKey("Backspace"), when: fresh, action: { command: "delete" } },
  ...CHOOSE_TOOL,
  TOGGLE_SNAPPING,
  UNDO,
  REDO,
  DUPLICATE,
  { match: isDuplicateShortcut, when: (press) => !press.inTextEntry, action: null },
];

// What the help lists ([UI-35b]): the tool keys first, then the other shortcuts, among them what the board binds no key
// for here: the drags, the wheel, Shift held, copy and paste, and the note field's Esc.
export const SHORTCUT_HELP: readonly ShortcutHelp[] = [
  ...CHOOSE_TOOL.flatMap((binding) => binding.help),
  ...TOGGLE_SNAPPING.help,
  { keys: ["Space-drag", "middle-drag", "right-drag"], does: "pan the view" },
  { keys: ["wheel"], does: "zoom" },
  ...DELETE.help,
  { keys: ["Shift"], does: "hold to keep the tool after placing or selecting" },
  ...CONFIRM_MODE.help,
  ...CANCEL_MODE.help,
  ...EDIT_NOTE.help,
  { keys: ["Esc"], does: "finish editing the note" },
  ...CLEAR_SELECTION.help,
  ...UNDO.help,
  ...REDO.help,
  { keys: ["Ctrl/Cmd+C"], does: "copy the selection" },
  { keys: ["Ctrl/Cmd+V"], does: "paste at the pointer" },
  ...DUPLICATE.help,
];

export function keyDown(press: KeyPress, state: BoardKeyState): KeyOutcome {
  const binding = KEY_BINDINGS.find((candidate) => candidate.match(press) && candidate.when(press, state));

  return binding ? { action: binding.action, preventDefault: !binding.keepsDefault } : { action: null, preventDefault: false };
}
