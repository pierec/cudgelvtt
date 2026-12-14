// What this seat's pointer and tools are doing: the tool and its style, snapping, the gesture under way from a press to
// its release, and the mode under way across clicks. It gives the tools a `ToolContext` over the board, the selection and the
// edits.

import { GRID_PERIOD, SQUARE_GUIDE } from "../domain/geometry";
import type { GridGuide } from "../domain/geometry";
import { hexGuideOf } from "../domain/hex";
import type { Preview, Style } from "../domain/model";
import { chamberScales } from "../domain/scale";
import { newId } from "../domain/sync";
import type { ObjectOpDraft, Point } from "../domain/wire";
import type { Handle } from "../render/handles";
import type { LabelText, Overlay, RulerShown } from "../render/overlay";
import { TOOL_BEHAVIORS } from "../tools/behaviors";
import type { Gesture, GestureOverlay, Mode, ModeOverlay, Modifiers, NoteRequest, PointerAt, Tool, ToolContext, ToolOutcome } from "../tools/context";
import { selectedHandles } from "../tools/handles";
import { panGesture } from "../tools/pan";
import type { ToolBehavior } from "../tools/tool";
import type { Beckons } from "./beckons.svelte";
import type { Board } from "./board.svelte";
import type { Edits } from "./edits";
import { IMAGE_UPLOADING } from "./image-adds.svelte";
import type { ImageAdds } from "./image-adds.svelte";
import type { Selection } from "./selection.svelte";
import { createEmitter } from "./emitter";
import type { Listenable } from "./emitter";
import type { Sync } from "./sync.svelte";

// The member chose `tool`, announced before the interaction switches to it.
export interface ToolChanged {
  tool: Tool;
}

// What a press did with the pointer: nothing, start a gesture that holds it until the release, or start one that also
// takes the press over from the browser.
export type Pressed = "none" | "held" | "taken";

// A tool asked that note `id`'s text field take the focus once its page shows, with the caret at `caret` when given.
export type NoteRequested = NoteRequest;

export interface InteractionPieces {
  sync: Pick<Sync, "model">;
  board: Pick<Board, "shown" | "renderList" | "entryOf" | "view" | "scale" | "dotRadius" | "changeView" | "boardWithout" | "holdPreview" | "refresh">;
  selection: Pick<Selection, "ids" | "select">;
  edits: Pick<Edits, "send" | "refuse">;
  images: Pick<ImageAdds, "add" | "isPlaceholder" | "drag">;
  beckons: Pick<Beckons, "send">;
}

// A left press within this many CSS pixels of where it began, on each axis, at any zoom, is still a click ([UI-67]).
export const DRAG_THRESHOLD = 4;

const NO_MODIFIERS: Modifiers = { shift: false, space: false };

// The tool the interaction starts on, and that a one-shot tool returns to.
const DEFAULT_TOOL: Tool = "select";

export class Interaction {
  #tool = $state<Tool>(DEFAULT_TOOL);
  #toolStyles = $state.raw<Partial<Record<Tool, Style>>>({});
  #mode = $state.raw<Mode | null>(null);
  #gesture = $state.raw<Gesture | null>(null);
  // Counts the gesture's moves, so what it draws over the board is read again after each.
  #gestureMoves = $state(0);

  snapping = $state(true);

  private readonly pieces: InteractionPieces;
  private readonly toolChanges = createEmitter<ToolChanged>();
  private readonly presses = createEmitter<void>();
  private readonly noteRequests = createEmitter<NoteRequested>();
  // Where the press began, and whether it can still become a click ([UI-67d], [UI-97b]).
  private pressedAt: PointerAt | null = null;
  private panning = false;
  private moved = false;
  private doubleClickAbsorbed = false;

  readonly toolChanged: Listenable<ToolChanged> = this.toolChanges;
  // A press on the board, announced before it starts any gesture.
  readonly pressed: Listenable<void> = this.presses;
  readonly noteRequested: Listenable<NoteRequested> = this.noteRequests;

  constructor(pieces: InteractionPieces) {
    this.pieces = pieces;
  }

  get tool(): Tool {
    return this.#tool;
  }

  private get behavior(): ToolBehavior {
    return TOOL_BEHAVIORS[this.#tool];
  }

  // The mode under way across clicks, such as the polygon being drawn or the ruler's measurement, if any.
  get mode(): Mode | null {
    return this.#mode;
  }

  // What the interaction draws over the board.
  get overlay(): Overlay {
    const shown = this.gestureOverlay();
    const mode = this.modeOverlay();

    return {
      handles: this.handles(),
      drawing: mode?.drawing ?? null,
      sizeReadout: shown?.sizeReadout ?? null,
      marquee: shown?.marquee ?? null,
      stroke: shown?.stroke ?? null,
      ruler: mode?.ruler ?? null,
    };
  }

  // The vertices of the polygon being drawn, if any.
  drawing(): readonly Point[] | null {
    return this.modeOverlay()?.drawing ?? null;
  }

  // The ruler's live measurement, if any.
  ruler(): RulerShown | null {
    return this.modeOverlay()?.ruler ?? null;
  }

  toolStyle(): Style {
    return this.#toolStyles[this.#tool] ?? {};
  }

  setToolStyle(tool: Tool, change: Style): void {
    this.#toolStyles = { ...this.#toolStyles, [tool]: { ...this.#toolStyles[tool], ...change } };
  }

  // The grid period that what this member creates, moves or resizes now snaps to ([UI-8b]): a square, or 0 while they
  // have snapping off ([UI-8]).
  grid(): number {
    return this.snapping ? GRID_PERIOD : 0;
  }

  toggleSnapping(): void {
    this.snapping = !this.snapping;
  }

  get guide(): GridGuide {
    const gestureGuide = this.#gesture?.guide?.();
    if (gestureGuide) {
      return gestureGuide;
    }

    const toolGuide = this.behavior.guide?.(this.context());
    if (toolGuide) {
      return toolGuide;
    }

    for (const id of this.pieces.selection.ids) {
      const object = this.pieces.board.shown.get(id);
      if (object?.kind === "hex") {
        return hexGuideOf(object);
      }
    }

    return SQUARE_GUIDE;
  }

  // Changing tool cancels the mode under way: the polygon being drawn is abandoned ([UI-27d]) and the ruler's
  // measurement cancelled ([UI-98g]).
  selectTool(tool: Tool): void {
    this.toolChanges.emit({ tool });
    this.cancelMode();
    this.#tool = tool;
  }

  // Esc cancels the mode under way: the polygon being drawn adds nothing ([UI-27d]) and the measurement is gone
  // ([UI-98g]); the tool stays.
  cancelMode(): void {
    this.#mode = null;
  }

  // Enter confirms the mode under way, if it can be confirmed, as finishing the polygon being drawn ([UI-27b]).
  confirmMode(mods: Modifiers): void {
    const mode = this.#mode;

    if (mode?.confirm) {
      this.step((ctx) => mode.confirm?.(ctx) ?? {}, mods);
    }
  }

  // The handles of the one selected object, as drawn and as grabbed.
  handles(): Handle[] {
    return selectedHandles(this.context());
  }

  // The size of the object being drawn or resized, shown just below it, or null when no such gesture is under way
  // ([UI-25], [UI-25d]).
  sizeReadout(): LabelText | null {
    return this.gestureOverlay()?.sizeReadout ?? null;
  }

  // A press starts the gesture of its button and tool: the middle or right button, or the left with Space held, pans.
  press(at: PointerAt, button: number, mods: Modifiers): Pressed {
    this.doubleClickAbsorbed = false;

    if (this.#gesture) {
      return "none";
    }

    this.presses.emit();
    const panShortcut = button === 1 || button === 2 || (button === 0 && mods.space);
    const behavior = this.behavior;
    this.panning = panShortcut || (button === 0 && behavior.pans === true);
    this.moved = panShortcut;
    this.pressedAt = at;

    const ctx = this.context();
    const gesture = panShortcut ? panGesture(ctx, at) : button === 0 ? (behavior.press?.(ctx, at) ?? null) : null;
    if (!gesture) {
      return "none";
    }

    this.#gesture = gesture;

    if (gesture.preview) {
      this.pieces.board.holdPreview(gesture.preview, gesture.reshow);
    }

    return !gesture.preview && !gesture.passive ? "taken" : "held";
  }

  // The gesture follows the pointer once it has gone beyond the drag threshold from the press, from the press point
  // on ([UI-67c], [UI-67d]); panning follows from the first pixel ([UI-67e]). The mode under way follows every move.
  move(at: PointerAt): void {
    const mode = this.#mode;
    if (mode?.hover) {
      this.#mode = mode.hover(this.context(), at);
    }

    const gesture = this.#gesture;
    if (!this.moved && !this.beyondThreshold(at)) {
      return;
    }

    this.moved = true;
    if (!gesture) {
      return;
    }

    gesture.move(at);
    this.#gestureMoves++;

    if (gesture.preview) {
      this.pieces.board.refresh();
    }
  }

  private beyondThreshold(at: PointerAt): boolean {
    const pressed = this.pressedAt;
    const threshold = this.panning ? 0 : DRAG_THRESHOLD;

    return pressed !== null && Math.max(Math.abs(at.client.x - pressed.client.x), Math.abs(at.client.y - pressed.client.y)) > threshold;
  }

  release(at: PointerAt, mods: Modifiers): void {
    const gesture = this.#gesture;
    this.move(at);

    if (!gesture) {
      return;
    }

    this.endGesture(gesture.release(mods), mods);
  }

  abandon(): void {
    if (this.#gesture) {
      this.moved ||= this.panning;
      this.#gesture.abandon?.();
      this.endGesture([], NO_MODIFIERS);
    }
  }

  // A click acts where its press began, unless the press was taken by another gesture; while a mode is under way, it
  // goes to the mode ([UI-27c], [UI-67b]), and otherwise to the tool, which may start one.
  click(released: PointerAt, mods: Modifiers, clickCount = 1): void {
    const behavior = this.behavior;
    if (this.moved || mods.space || (this.panning && !behavior.pans)) {
      return;
    }

    const at = this.pressedAt ?? released;
    const mode = this.#mode;
    const next = this.step((ctx) => (mode ? mode.click(ctx, at.world, mods) : behavior.click(ctx, at.world, mods)), mods, released);

    if (mode?.absorbsDoubleClick && !next) {
      this.doubleClickAbsorbed = clickCount > 1;
    }
  }

  // A double click acts where its second press began, unless that press became a drag; while a mode is under way it
  // goes to the mode, finishing the polygon being drawn ([UI-27b]), and otherwise does what the tool does with one.
  doubleClick(dblclicked: PointerAt, mods: Modifiers): void {
    if (this.doubleClickAbsorbed) {
      this.doubleClickAbsorbed = false;
      return;
    }

    if (this.moved || this.panning) {
      return;
    }

    const at = this.pressedAt ?? dblclicked;
    const mode = this.#mode;
    const behavior = this.behavior;

    if (!mode) {
      this.step((ctx) => behavior.doubleClick?.(ctx, at.world) ?? {}, mods);
    } else if (mode.doubleClick) {
      this.step((ctx) => mode.doubleClick?.(ctx) ?? {}, mods);
    }
  }

  // The first image of `files` the board can take: dropped, it lands at the drop ([UI-5]); pasted, centered on `at`
  // ([UI-5b]).
  dropImage(files: readonly Blob[], at: Point): Promise<void> {
    return this.pieces.images.add(files, { id: newId(), at, placement: "drop", grid: () => this.grid() });
  }

  pasteImage(files: readonly Blob[], at: Point): Promise<void> {
    return this.pieces.images.add(files, { id: newId(), at, placement: "paste", grid: () => this.grid() });
  }

  // A click, a double click or Enter takes a step of the tool or the mode under way, which is set aside meanwhile, so
  // what the step sends finds none under way. The mode that follows follows the pointer from `pointer` on, where the
  // click was released, and is under way before the outcome is carried out, so a tool change cancels it.
  private step(take: (ctx: ToolContext) => ToolOutcome, mods: Modifiers, pointer?: PointerAt): Mode | null {
    this.#mode = null;

    const ctx = this.context();
    const outcome = take(ctx);
    const next = outcome.mode ?? null;

    this.#mode = (pointer && next?.hover?.(ctx, pointer)) || next;
    this.carryOut(outcome, mods);

    return next;
  }

  // Carries out what a step or a gesture came to, in a fixed order: its ops go as one action, shown by the gesture's
  // `preview` when it held one, then the member's selection, then the end of a one-shot tool's turn, and last the
  // request for a note's page, which a tool change would drop.
  private carryOut({ ops = [], select, done, editNote }: ToolOutcome, mods: Modifiers, preview?: Preview): void {
    this.pieces.edits.send(ops, { preview });

    if (select) {
      this.pieces.selection.select(select);
    }

    if (done) {
      this.returnToSelect(mods);
    }

    if (editNote) {
      this.noteRequests.emit(editNote);
    }
  }

  private modeOverlay(): ModeOverlay | null {
    return this.#mode?.overlay(this.context()) ?? null;
  }

  private gestureOverlay(): GestureOverlay | null {
    void this.#gestureMoves;

    return this.#gesture?.overlay?.() ?? null;
  }

  // The gesture's ops go as one action; its preview stays until that op settles, and the board is laid out again. A
  // gesture that adds an object ends a one-shot tool's turn.
  private endGesture(issued: ObjectOpDraft[], mods: Modifiers): void {
    const preview = this.#gesture?.preview;
    this.#gesture = null;

    this.carryOut({ ops: issued, done: issued.some((op) => op.type === "add") }, mods, preview);

    if (!preview) {
      this.pieces.board.refresh();
    }
  }

  // A one-shot tool returns to select once its action is complete, unless Shift is held ([UI-24g], [UI-24h], [UI-24j], [BECKON-4]).
  private returnToSelect(mods: Modifiers): void {
    if (!mods.shift && this.behavior.oneShot) {
      this.selectTool(DEFAULT_TOOL);
    }
  }

  private context(): ToolContext {
    const { sync, board, selection, edits, images, beckons } = this.pieces;

    return {
      get shown() {
        return board.shown;
      },
      get committed() {
        return sync.model.objects;
      },
      get scales() {
        return chamberScales(sync.model.meta);
      },
      get renderList() {
        return board.renderList;
      },
      get selection() {
        return selection.ids;
      },
      entryOf: (id) => board.entryOf(id),
      get view() {
        return board.view;
      },
      toolStyle: () => this.toolStyle(),
      grid: () => this.grid(),
      guide: () => this.guide,
      reach: (pixels) => pixels / board.scale(),
      dotRadius: () => board.dotRadius(),
      select: (ids) => selection.select(ids),
      beckon: (target) => beckons.send(target),
      changeView: (change) => board.changeView(change),
      isImageAdd: (id) => images.isPlaceholder(id),
      dragImageAdd: (id, object) => images.drag(id, object),
      refuseImageAttach: () => edits.refuse(IMAGE_UPLOADING),
      boardWithout: (preview) => board.boardWithout(preview),
    };
  }
}
