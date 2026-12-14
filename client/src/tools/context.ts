// What a tool sees of the chamber: the board as this seat shows it, the selection, the tool's style, and the few
// commands a tool may give; and what a tool's step comes to. `Interaction` builds the context and carries out the
// outcome; a tool never reaches past them.

import type { GridGuide, Objects } from "../domain/geometry";
import type { Preview, Style } from "../domain/model";
import type { Scales } from "../domain/scale";
import type { View } from "../domain/view";
import type { BeckonTarget, NewObject, ObjectOpDraft, Point } from "../domain/wire";
import type { RenderItem } from "../render/layout";
import type { Overlay } from "../render/overlay";

// The tools in the toolbar's order.
export const TOOLS = ["pan", "select", "room", "hex", "poi", "note", "line", "frame", "beckon", "ruler"] as const;

export type Tool = (typeof TOOLS)[number];

export interface PointerAt {
  world: Point;
  client: Point;
}

// The keys held with a press, a click or a key: Shift keeps a placing tool ([UI-24g]) and adds to a selection
// ([UI-7d], [UI-36b]); Space turns a press into a pan.
export interface Modifiers {
  shift: boolean;
  space: boolean;
}

export interface ToolContext {
  // The objects as this seat shows them, and as the server committed them.
  readonly shown: Objects;
  readonly committed: Objects;
  readonly scales: Scales;
  readonly renderList: readonly RenderItem[];
  readonly selection: readonly string[];
  entryOf(id: string): RenderItem | undefined;
  readonly view: View;
  toolStyle(): Style;
  grid(): number;
  // The guide what is placed, moved or measured now snaps to.
  guide(): GridGuide;
  // A distance in CSS pixels, in world units at the current zoom.
  reach(pixels: number): number;
  dotRadius(): number;
  // Selects `ids` while a gesture is under way.
  select(ids: readonly string[]): void;
  // Calls the other members' attention to `target`; no edit ([BECKON-14]).
  beckon(target: BeckonTarget): void;
  changeView(change: (view: View) => void): void;
  // The placeholder still editable before the add op is issued.
  isImageAdd(id: string): boolean;
  // Shows the placeholder where a drag before issue has it, until `null` ends the drag ([UI-5e]).
  dragImageAdd(id: string, object: NewObject | null): void;
  // Announces that no line end can attach to an image still uploading, or that edits are paused ([UI-5t], [SYNC-15d]).
  refuseImageAttach(): void;
  boardWithout(preview: Preview): Objects;
}

// Note `id`'s text field is to take the focus once its page shows, with the caret at `caret` when given.
export interface NoteRequest {
  id: string;
  caret?: number;
}

// What a click, a double click or a mode's step comes to, carried out in this order: `ops` go as one action
// ([SYNC-12]), the member's selection becomes `select`, `done` ends a one-shot tool's turn, as placing or selecting an
// object, beckoning or measuring does, and `editNote` asks for a note's page last, since a tool change drops such a
// request. `mode` is the mode under way after the step, if any.
export interface ToolOutcome {
  ops?: readonly ObjectOpDraft[];
  select?: readonly string[];
  done?: boolean;
  editNote?: NoteRequest;
  mode?: Mode;
}

// What a gesture draws of itself over the board.
export type GestureOverlay = Partial<Pick<Overlay, "marquee" | "stroke" | "sizeReadout">>;

// A gesture runs from a press to its release. `move` follows the pointer and may fill `preview`; `release`
// returns the ops the gesture comes to, none when it changed nothing, sent as one op ([SYNC-8], [SYNC-12]).
// `reshow` restates the preview when the board changes under it; `overlay` is what it draws over the board;
// `abandon` takes back what it showed outside its preview when it ends without a release. A gesture without a preview
// takes over the press, which then does nothing else, unless it is `passive`.
export interface Gesture {
  guide?: () => GridGuide;
  preview?: Preview;
  passive?: boolean;
  reshow?: () => void;
  move(at: PointerAt): void;
  release(mods: Modifiers): ObjectOpDraft[];
  abandon?(): void;
  overlay?(): GestureOverlay | null;
}

// What a mode draws of itself over the board.
export type ModeOverlay = Partial<Pick<Overlay, "drawing" | "ruler">>;

// A mode spans several clicks, such as the polygon being drawn or the ruler's measurement; Esc or a tool change
// cancels it. Each step's outcome holds the mode that follows, none once it has ended. `hover` follows the pointer from
// the click that started the mode on, pressed or not; `confirm` is what Enter does, a mode without one leaving Enter
// to the board. A mode that `absorbsDoubleClick` ends on a click whose double click then does nothing more.
export interface Mode {
  absorbsDoubleClick?: boolean;
  click(ctx: ToolContext, at: Point, mods: Modifiers): ToolOutcome;
  hover?(ctx: ToolContext, at: PointerAt): Mode;
  doubleClick?(ctx: ToolContext): ToolOutcome;
  confirm?(ctx: ToolContext): ToolOutcome;
  overlay(ctx: ToolContext): ModeOverlay;
}
