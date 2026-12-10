// Pointer, wheel, drop and keyboard input on the board, turned into tools and gestures.

import { CLIPPING_TYPE, clippingFrom, clippingText } from "../domain/clipboard";
import { resetZoom, screenToWorld, zoomAt, zoomByFactor } from "../domain/view";
import type { Point } from "../domain/wire";
import type { Chamber } from "../state/chamber.svelte";
import { selectedObjects } from "../state/selected";
import type { Modifiers, PointerAt, Tool } from "../tools/context";
import { keyDown } from "./keys";
import type { KeyCommand } from "./keys";
import type { Viewport } from "./viewport";

const WHEEL_LINE_PIXELS = 40;
const TEXT_ENTRY = "input, textarea, select, [contenteditable]";
const SPACE_ACTIVATED = `${TEXT_ENTRY}, button, a[href], summary`;

export interface BoardInput {
  pointerdown(event: PointerEvent): void;
  pointermove(event: PointerEvent): void;
  pointerleave(): void;
  pointerup(event: PointerEvent): void;
  abandon(): void;
  click(event: MouseEvent): void;
  dblclick(event: MouseEvent): void;
  wheel(event: WheelEvent): void;
  dragover(event: DragEvent): void;
  drop(event: DragEvent): void;
  keydown(event: KeyboardEvent): void;
  keyup(event: KeyboardEvent): void;
  copy(event: ClipboardEvent): void;
  paste(event: ClipboardEvent): void;
  blur(): void;
}

// Text highlighted on the page, such as a notice's, which Ctrl/Cmd+C copies instead of an object.
function pageTextHighlighted(): boolean {
  const selection = window.getSelection();

  return selection !== null && !selection.isCollapsed;
}

// While a modal dialog is open, keys belong to it, never to the board behind it.
function modalOpen(): boolean {
  return document.querySelector("dialog:modal") !== null;
}

function matches(target: EventTarget | null, selector: string): boolean {
  return target instanceof Element && target.closest(selector) !== null;
}

// Back to 100% around the middle of the canvas ([UI-1b]).
export function resetZoomOf(chamber: Chamber, viewport: Viewport): void {
  const { width, height } = viewport.size();

  chamber.board.changeView((view) => resetZoom(view, width / 2, height / 2));
}

// Zoom around the middle of the canvas by a fixed factor ([UI-77b], [UI-77c]).
export function zoomByFactorOf(chamber: Chamber, viewport: Viewport, factor: number): void {
  const { width, height } = viewport.size();

  chamber.board.changeView((view) => zoomByFactor(view, width / 2, height / 2, factor));
}

export function createInput(chamber: Chamber, canvas: HTMLCanvasElement): BoardInput {
  const interaction = chamber.interaction;
  const pointer = { spaceHeld: false, over: null as Point | null };

  function canvasPosition(event: MouseEvent): Point {
    const box = canvas.getBoundingClientRect();

    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  function worldPosition(event: MouseEvent): Point {
    const at = canvasPosition(event);

    return screenToWorld(chamber.board.view, at.x, at.y);
  }

  function pointerAt(event: MouseEvent): PointerAt {
    return { world: worldPosition(event), client: { x: event.clientX, y: event.clientY } };
  }

  function modifiers(event: MouseEvent | KeyboardEvent): Modifiers {
    return { shift: event.shiftKey, space: pointer.spaceHeld };
  }

  function pointerdown(event: PointerEvent): void {
    const pressed = interaction.press(pointerAt(event), event.button, modifiers(event));
    if (pressed === "none") {
      return;
    }

    canvas.setPointerCapture(event.pointerId);

    if (pressed === "taken") {
      event.preventDefault();
    }
  }

  function pointermove(event: PointerEvent): void {
    pointer.over = worldPosition(event);
    interaction.move(pointerAt(event));
  }

  function pointerup(event: PointerEvent): void {
    pointer.over = worldPosition(event);
    interaction.release(pointerAt(event), modifiers(event));
  }

  function click(event: MouseEvent): void {
    if (event.button === 0) {
      interaction.click(pointerAt(event), modifiers(event), event.detail);
    }
  }

  function dblclick(event: MouseEvent): void {
    interaction.doubleClick(pointerAt(event), modifiers(event));
  }

  function wheelPixels(event: WheelEvent): number {
    if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
      return event.deltaY * WHEEL_LINE_PIXELS;
    }

    return event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? event.deltaY * canvas.clientHeight : event.deltaY;
  }

  function wheel(event: WheelEvent): void {
    event.preventDefault();

    const at = canvasPosition(event);
    chamber.board.changeView((view) => zoomAt(view, at.x, at.y, wheelPixels(event)));
  }

  function drop(event: DragEvent): void {
    event.preventDefault();

    const file = [...(event.dataTransfer?.files ?? [])].find((candidate) => candidate.type.startsWith("image/"));
    if (file) {
      void interaction.dropImage(file, worldPosition(event));
    }
  }

  function run(command: KeyCommand, tool: Tool | undefined, mods: Modifiers): void {
    switch (command) {
      case "hold-space":
        pointer.spaceHeld = true;
        break;
      case "finish-polygon":
        interaction.finishPolygon(mods);
        break;
      case "abandon-polygon":
        interaction.abandonPolygon();
        break;
      case "cancel-ruler":
        interaction.cancelRuler();
        break;
      case "edit-note":
        editSelectedNote();
        break;
      case "skip-note-edit":
        chamber.notes.cancelRequest();
        break;
      case "clear-selection":
        chamber.selection.clear();
        break;
      case "choose-tool":
        if (tool) {
          interaction.selectTool(tool);
        }
        break;
      case "toggle-snapping":
        interaction.snapping = !interaction.snapping;
        break;
      case "delete":
        chamber.edits.deleteSelection();
        break;
      case "undo":
        chamber.sync.undo();
        break;
      case "redo":
        chamber.sync.redo();
        break;
      case "duplicate":
        chamber.edits.duplicateSelection();
        break;
    }
  }

  function editSelectedNote(): void {
    const id = selectedNote();
    if (id !== null) {
      chamber.notes.request(id);
    }
  }

  function selectedNote(): string | null {
    const [only, ...others] = selectedObjects(chamber.board.shown, chamber.selection.ids);

    return only?.kind === "note" && others.length === 0 ? only.id : null;
  }

  function keydown(event: KeyboardEvent): void {
    if (modalOpen()) {
      return;
    }

    const action = keyDown(
      {
        code: event.code,
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        repeat: event.repeat,
        inTextEntry: matches(event.target, TEXT_ENTRY),
        inSpaceControl: matches(event.target, SPACE_ACTIVATED),
        inNotePage: matches(event.target, ".note-page"),
      },
      { drawing: interaction.drawing !== null, tool: interaction.tool, noteSelected: selectedNote() !== null, noteFocusPending: chamber.notes.pending !== null, measuring: interaction.measuring },
    );

    if (action.preventDefault) {
      event.preventDefault();
    }

    if (action.command) {
      run(action.command, action.tool, modifiers(event));
    }
  }

  function boardOwnsClipboard(event: ClipboardEvent): boolean {
    return !modalOpen() && !matches(event.target, TEXT_ENTRY);
  }

  function copy(event: ClipboardEvent): void {
    if (!boardOwnsClipboard(event) || pageTextHighlighted()) {
      return;
    }

    const clipping = chamber.edits.copySelection();
    if (clipping && event.clipboardData) {
      event.clipboardData.setData(CLIPPING_TYPE, clippingText(clipping, chamber.chamberPath));
      event.preventDefault();
    }
  }

  function viewCentre(): Point {
    return screenToWorld(chamber.board.view, canvas.clientWidth / 2, canvas.clientHeight / 2);
  }

  function pasteClipping(text: string): boolean {
    const copied = clippingFrom(text);
    if (copied) {
      chamber.edits.paste(copied.clipping, copied.chamber, pointer.over);
    }

    return copied !== null;
  }

  function paste(event: ClipboardEvent): void {
    const data = event.clipboardData;
    if (!boardOwnsClipboard(event) || !data) {
      return;
    }

    if (data.types.includes(CLIPPING_TYPE) && pasteClipping(data.getData(CLIPPING_TYPE))) {
      event.preventDefault();
      return;
    }

    const file = [...data.files].find((candidate) => candidate.type.startsWith("image/"));
    if (file) {
      event.preventDefault();
      void interaction.pasteImage(file, pointer.over ?? viewCentre());
    }
  }

  function keyup(event: KeyboardEvent): void {
    if (event.code !== "Space") {
      return;
    }

    pointer.spaceHeld = false;

    if (!matches(event.target, SPACE_ACTIVATED)) {
      event.preventDefault();
    }
  }

  return {
    pointerdown,
    pointermove,
    pointerleave: () => {
      pointer.over = null;
    },
    pointerup,
    abandon: () => interaction.abandon(),
    click,
    dblclick,
    wheel,
    dragover: (event) => event.preventDefault(),
    drop,
    keydown,
    keyup,
    copy,
    paste,
    blur: () => {
      pointer.spaceHeld = false;
    },
  };
}
