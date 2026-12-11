// What a tool sees of the chamber: the board as this seat shows it, the selection, the tool's style, and the few
// commands a tool may give. `Interaction` builds it; a tool never reaches past it.

import type { Clipping } from "../domain/clipboard";
import type { ImageSize } from "../domain/image-add";
import type { GridGuide, Objects } from "../domain/geometry";
import type { Preview, Style } from "../domain/model";
import type { AddingAction } from "../domain/selection-restore";
import type { Upload } from "../domain/sync";
import type { View } from "../domain/view";
import type { BeckonTarget, NewObject, ObjectOpDraft, Point, UploadedImage } from "../domain/wire";
import type { RenderItem } from "../render/layout";
import type { Overlay } from "../render/overlay";

export type Tool = "pan" | "select" | "room" | "hex" | "frame" | "poi" | "note" | "line" | "beckon" | "ruler";

export const TOOLS: readonly Tool[] = ["pan", "select", "room", "hex", "poi", "note", "line", "frame", "beckon", "ruler"];

// The tools the select tool replaces once their one-shot action is complete.
export const ONE_SHOT_TOOLS: readonly Tool[] = ["room", "hex", "frame", "line", "note", "poi", "beckon", "ruler"];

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
  readonly renderList: readonly RenderItem[];
  readonly selection: readonly string[];
  entryOf(id: string): RenderItem | undefined;
  toolStyle(): Style;
  grid(): number;
  // A distance in CSS pixels, in world units at the current zoom.
  reach(pixels: number): number;
  dotRadius(): number;
  select(ids: readonly string[]): void;
  toggle(id: string): void;
  // Calls the other members' attention to `target`; no edit ([BECKON-14]).
  beckon(target: BeckonTarget): void;
  changeView(change: (view: View) => void): void;
  // An adding action begins now, though its ops go later, as an image's do after its upload ([UI-5b], [UI-5c]).
  beginAdding(): AddingAction;
  // Sends `ops` as one action, shown until it settles; `action` marks adds selected when it began earlier. The op's
  // id, or null when it sent nothing.
  submit(ops: readonly ObjectOpDraft[], action?: AddingAction): string | null;
  paste(clipping: Clipping, at: Point): void;
  // The natural pixels of a local image file, before its upload ([UI-5d]).
  imageSize(file: Blob): Promise<ImageSize>;
  // Shows `placeholder` and selects it from this action ([UI-5c], [UI-24k]) while `upload` runs, then `send` issues its
  // add. It stays until that op settles, or goes at once when either gives null ([UI-5g]).
  holdImageAdd(placeholder: NewObject, upload: () => Promise<UploadedImage | null>, send: (image: UploadedImage) => string | null): Promise<void>;
  // The placeholder still editable before the add op is issued.
  isImageAdd(id: string): boolean;
  // Restates the placeholder's box and parent as a move before issue ([UI-5e]).
  moveImageAdd(id: string, object: NewObject): void;
  // The placeholder's current box and id, which the add op uses ([UI-5e], [UI-24q]).
  imageAddObject(id: string): NewObject | undefined;
  boardWithout(preview: Preview): Objects;
  // The note's text field is to take the focus once its page shows, with the caret at `caret`.
  requestNote(id: string, caret?: number): void;
  upload(file: Blob): Promise<Upload>;
  refused(code: string): void;
  // The tool placed or selected an object, or beckoned, which ends a one-shot tool's turn.
  toolDone(): void;
}

// What a gesture draws of itself over the board.
export type GestureOverlay = Partial<Pick<Overlay, "marquee" | "stroke" | "sizeReadout">>;

// A gesture runs from a press to its release. `move` follows the pointer and may fill `preview`; `release`
// returns the ops the gesture comes to, none when it changed nothing, sent as one op ([SYNC-8], [SYNC-12]).
// `reshow` restates the preview when the board changes under it; `overlay` is what it draws over the board. A
// gesture without a preview takes over the press, which then does nothing else, unless it is `passive`.
export interface Gesture {
  guide?: () => GridGuide;
  preview?: Preview;
  passive?: boolean;
  reshow?: () => void;
  move(at: PointerAt): void;
  release(mods: Modifiers): ObjectOpDraft[];
  overlay?(): GestureOverlay | null;
}
