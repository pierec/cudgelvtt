// What this seat's pointer and tools are doing: the tool and its style, snapping, the gesture under way from a press to
// its release, and the polygon being drawn. It gives the tools a `ToolContext` over the board, the selection and the
// edits.

import { GRID_PERIOD, SQUARE_GUIDE } from "../domain/geometry";
import type { GridGuide } from "../domain/geometry";
import { hexGuideOf } from "../domain/hex";
import type { ImageSize } from "../domain/image-add";
import { hexToolGuide } from "../domain/model";
import type { Style } from "../domain/model";
import { rulerDistance, rulerEnd, rulerText } from "../domain/ruler";
import type { RulerMeasure } from "../domain/ruler";
import { screenToWorld, worldToScreen } from "../domain/view";
import type { BeckonTarget, ObjectOpDraft, Point } from "../domain/wire";
import type { Handle } from "../render/handles";
import type { LabelText, Overlay, RulerShown } from "../render/overlay";
import { clickWithTool, doubleClickToSelect, pasteImage, placeImage } from "../tools/clicks";
import { ONE_SHOT_TOOLS } from "../tools/context";
import type { Gesture, GestureOverlay, Modifiers, PointerAt, Tool, ToolContext } from "../tools/context";
import { panGesture, toolGesture } from "../tools/gestures";
import { selectedHandles } from "../tools/handles";
import { drawnOn, finishPolygon } from "../tools/polygon";
import type { Drawing } from "../tools/polygon";
import type { Board } from "./board.svelte";
import type { Edits } from "./edits";
import type { PendingImages } from "./pending-images.svelte";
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
export interface NoteRequested {
  id: string;
  caret?: number;
}

export interface InteractionPieces {
  chamberPath: string;
  sync: Pick<Sync, "model" | "refuse" | "upload">;
  board: Pick<Board, "shown" | "renderList" | "entryOf" | "view" | "scale" | "dotRadius" | "changeView" | "boardWithout" | "holdPreview" | "refresh">;
  selection: Pick<Selection, "ids" | "select" | "toggle" | "beginAdding" | "placed">;
  edits: Pick<Edits, "submit" | "paste" | "submitGesture">;
  images: Pick<PendingImages, "hold" | "isPlaceholder" | "move" | "objectOf">;
  imageSize: (file: Blob) => Promise<ImageSize>;
  beckon: (target: BeckonTarget) => void;
}

// A left press within this many CSS pixels of where it began, on each axis, at any zoom, is still a click ([UI-67]).
export const DRAG_THRESHOLD = 4;

const NO_MODIFIERS: Modifiers = { shift: false, space: false };

export class Interaction {
  #tool = $state<Tool>("select");
  #toolStyles = $state.raw<Partial<Record<Tool, Style>>>({});
  #drawing = $state.raw<Drawing | null>(null);
  #ruler = $state.raw<RulerMeasure | null>(null);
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
  private skipDoubleClickAfterRuler = false;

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

  get toolStyles(): Partial<Record<Tool, Style>> {
    return this.#toolStyles;
  }

  // The polygon being drawn, if any.
  get drawing(): Drawing | null {
    return this.#drawing;
  }

  // The ruler holds a measurement the pointer is completing.
  get measuring(): boolean {
    return this.#ruler !== null;
  }

  // What the interaction draws over the board.
  get overlay(): Overlay {
    const shown = this.gestureOverlay();

    return {
      handles: this.handles(),
      drawing: this.#drawing?.vertices ?? null,
      sizeReadout: shown?.sizeReadout ?? null,
      marquee: shown?.marquee ?? null,
      stroke: shown?.stroke ?? null,
      ruler: this.ruler(),
    };
  }

  // The ruler's live measurement, its moving end snapped under the current preference and guide; the reference
  // point stays where it was clicked. Client-only: nothing is stored or sent.
  ruler(): RulerShown | null {
    const measure = this.#ruler;
    if (!measure) {
      return null;
    }

    const { x, y } = measure.screen;
    const to = this.rulerEnd(screenToWorld(this.pieces.board.view, x, y));

    return { from: measure.from, to, text: rulerText(rulerDistance(measure.from, to)) };
  }

  private rulerEnd(pointer: Point): Point {
    return this.snapping ? rulerEnd(pointer, this.pieces.board.shown, this.guide, this.pieces.board.dotRadius()) : pointer;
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

  get guide(): GridGuide {
    const gestureGuide = this.#gesture?.guide?.();
    if (gestureGuide) {
      return gestureGuide;
    }

    if (this.#tool === "hex") {
      return hexToolGuide(this.toolStyle());
    }

    if (this.#tool !== "beckon" && this.#tool !== "ruler" && ONE_SHOT_TOOLS.includes(this.#tool)) {
      return SQUARE_GUIDE;
    }

    for (const id of this.pieces.selection.ids) {
      const object = this.pieces.board.shown.get(id);
      if (object?.kind === "hex") {
        return hexGuideOf(object);
      }
    }

    return SQUARE_GUIDE;
  }

  // Changing tool abandons the polygon being drawn ([UI-27d]) and cancels the ruler's measurement.
  selectTool(tool: Tool): void {
    this.toolChanges.emit({ tool });
    this.abandonPolygon();
    this.cancelRuler();
    this.#tool = tool;
  }

  cancelRuler(): void {
    this.#ruler = null;
  }

  // The handles of the one selected object, as drawn and as grabbed.
  handles(): Handle[] {
    return selectedHandles(this.context(NO_MODIFIERS));
  }

  // The size of the object being drawn or resized, shown just below it, or null when no such gesture is under way
  // ([UI-25], [UI-25d]).
  sizeReadout(): LabelText | null {
    return this.gestureOverlay()?.sizeReadout ?? null;
  }

  // A press starts the gesture of its button and tool: the middle or right button, or the left with Space held, pans.
  press(at: PointerAt, button: number, mods: Modifiers): Pressed {
    this.skipDoubleClickAfterRuler = false;

    if (this.#gesture) {
      return "none";
    }

    this.presses.emit();
    const panShortcut = button === 1 || button === 2 || (button === 0 && mods.space);
    this.panning = panShortcut || (button === 0 && this.#tool === "pan");
    this.moved = panShortcut;
    this.pressedAt = at;

    const ctx = this.context(mods);
    const gesture = this.panning ? panGesture(ctx, at) : button === 0 ? toolGesture(ctx, this.#tool, at) : null;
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
  // on ([UI-67c], [UI-67d]); panning follows from the first pixel ([UI-67e]).
  move(at: PointerAt): void {
    if (this.#ruler) {
      this.#ruler = { ...this.#ruler, screen: worldToScreen(this.pieces.board.view, at.world.x, at.world.y) };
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
      this.endGesture([], NO_MODIFIERS);
    }
  }

  // A click acts where its press began, unless the press was taken by another gesture; while a polygon is being
  // drawn, it goes to the polygon ([UI-27c], [UI-67b]).
  click(released: PointerAt, mods: Modifiers, clickCount = 1): void {
    if (this.moved || mods.space || (this.panning && this.#tool !== "pan")) {
      return;
    }

    const at = this.pressedAt ?? released;

    if (this.#tool === "ruler") {
      if (this.#ruler) {
        clickWithTool(this.context(mods), "ruler", at.world, mods.shift);
        this.#ruler = null;
        this.skipDoubleClickAfterRuler = clickCount > 1;
        this.returnToSelect(mods);
      } else {
        const from = this.rulerEnd(at.world);
        clickWithTool(this.context(mods), "ruler", at.world, mods.shift);
        this.#ruler = { from, screen: worldToScreen(this.pieces.board.view, released.world.x, released.world.y) };
      }

      return;
    }

    const ctx = this.context(mods);
    const drawing = this.#drawing;

    if (drawing) {
      const drawn = drawnOn(ctx, drawing, at.world);

      if (drawn) {
        this.#drawing = drawn;
      } else {
        this.finishPolygon(mods);
      }

      return;
    }

    const started = clickWithTool(ctx, this.#tool, at.world, mods.shift);
    if (started) {
      this.#drawing = started;
    }
  }

  // A double click acts where its second press began, unless that press became a drag; it finishes the polygon being
  // drawn ([UI-27b]), and with the select tool acts on what it hits.
  doubleClick(dblclicked: PointerAt, mods: Modifiers): void {
    if (this.skipDoubleClickAfterRuler) {
      this.skipDoubleClickAfterRuler = false;
      return;
    }

    if (this.moved || this.panning) {
      return;
    }

    const at = this.pressedAt ?? dblclicked;

    if (this.#drawing) {
      this.finishPolygon(mods);
    } else if (this.#tool === "select") {
      doubleClickToSelect(this.context(mods), at.world);
    }
  }

  finishPolygon(mods: Modifiers): void {
    const drawing = this.#drawing;
    if (!drawing) {
      return;
    }

    this.#drawing = null;
    finishPolygon(this.context(mods), drawing);
  }

  // The polygon being drawn is dropped, adding nothing ([UI-27d]).
  abandonPolygon(): void {
    this.#drawing = null;
  }

  dropImage(file: Blob, at: Point): Promise<void> {
    return placeImage(this.context(NO_MODIFIERS), file, at);
  }

  pasteImage(file: Blob, at: Point): Promise<void> {
    return pasteImage(this.context(NO_MODIFIERS), file, at);
  }

  private gestureOverlay(): GestureOverlay | null {
    void this.#gestureMoves;

    return this.#gesture?.overlay?.() ?? null;
  }

  // The gesture's ops go as one action; its preview stays until that op settles, and the board is laid out again.
  private endGesture(issued: ObjectOpDraft[], mods: Modifiers): void {
    const preview = this.#gesture?.preview;
    this.#gesture = null;

    this.pieces.edits.submitGesture(issued, preview ?? null);

    if (issued.some((op) => op.type === "add")) {
      this.returnToSelect(mods);
    }

    if (!preview) {
      this.pieces.board.refresh();
    }
  }

  // A one-shot tool returns to select once its action is complete, unless Shift is held ([UI-24g], [UI-24h], [UI-24j], [BECKON-4]).
  private returnToSelect(mods: Modifiers): void {
    if (!mods.shift && ONE_SHOT_TOOLS.includes(this.#tool)) {
      this.selectTool("select");
    }
  }

  private context(mods: Modifiers): ToolContext {
    const { chamberPath, sync, board, selection, edits, images, imageSize, beckon } = this.pieces;

    return {
      get shown() {
        return board.shown;
      },
      get committed() {
        return sync.model.objects;
      },
      get renderList() {
        return board.renderList;
      },
      get selection() {
        return selection.ids;
      },
      entryOf: (id) => board.entryOf(id),
      toolStyle: () => this.toolStyle(),
      grid: () => this.grid(),
      reach: (pixels) => pixels / board.scale(),
      dotRadius: () => board.dotRadius(),
      select: (ids) => selection.select(ids),
      toggle: (id) => selection.toggle(id),
      beckon,
      changeView: (change) => board.changeView(change),
      beginAdding: () => selection.beginAdding(),
      submit: (ops, action) => edits.submit(ops, action),
      paste: (clipping, at) => edits.paste(clipping, chamberPath, at),
      imageSize,
      holdImageAdd: (placeholder, upload, send) => {
        const held = images.hold(placeholder, upload, send);
        selection.placed([placeholder.id]);

        return held;
      },
      isImageAdd: (id) => images.isPlaceholder(id),
      moveImageAdd: (id, object) => images.move(id, object),
      imageAddObject: (id) => images.objectOf(id),
      boardWithout: (preview) => board.boardWithout(preview),
      requestNote: (id, caret) => this.noteRequests.emit({ id, caret }),
      upload: (file) => sync.upload(file),
      refused: (code) => sync.refuse(code),
      toolDone: () => this.returnToSelect(mods),
    };
  }
}
