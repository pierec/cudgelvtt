// Pointer, wheel, drop and keyboard input on the board, turned into tools and gestures.

import { CLIPPING_TYPE, clippingFrom, clippingText } from "../domain/clipboard";
import { resetZoom, screenToWorld, zoomAt } from "../domain/view";
import type { Point } from "../domain/wire";
import type { Chamber, PointerAt, Tool } from "../state/chamber.svelte";
import { selectedObjects } from "../state/selected";
import { clickWithTool, doubleClick, finishPolygon, pasteImage, placeImage } from "./tools/clicks";
import { panGesture, toolGesture } from "./tools/gestures";
import { keyDown } from "./tools/keys";
import type { KeyCommand } from "./tools/keys";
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

export function createInput(chamber: Chamber, canvas: HTMLCanvasElement): BoardInput {
  const pointer = { pressedAt: null as Point | null, moved: false, spaceHeld: false, over: null as Point | null };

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

  function gestureFor(event: PointerEvent): ReturnType<typeof toolGesture> {
    if (event.button === 1 || event.button === 2 || (event.button === 0 && pointer.spaceHeld)) {
      return panGesture(chamber, pointerAt(event));
    }

    return event.button === 0 ? toolGesture(chamber, chamber.tool, pointerAt(event)) : null;
  }

  function pointerdown(event: PointerEvent): void {
    chamber.shiftHeld = event.shiftKey;

    if (chamber.gesture) {
      return;
    }

    chamber.notes.finish();

    pointer.moved = false;
    pointer.pressedAt = { x: event.clientX, y: event.clientY };

    const gesture = gestureFor(event);
    if (!gesture) {
      return;
    }

    chamber.beginGesture(gesture);
    canvas.setPointerCapture(event.pointerId);

    if (!gesture.preview && !gesture.passive) {
      event.preventDefault();
    }
  }

  function pointermove(event: PointerEvent): void {
    pointer.over = worldPosition(event);

    const gesture = chamber.gesture;
    const pressed = pointer.pressedAt;
    if (!gesture || (pressed && event.clientX === pressed.x && event.clientY === pressed.y && !pointer.moved)) {
      return;
    }

    pointer.moved = true;
    gesture.move(pointerAt(event));

    if (gesture.preview) {
      chamber.board.refresh();
    }
  }

  function pointerup(event: PointerEvent): void {
    chamber.shiftHeld = event.shiftKey;

    const gesture = chamber.gesture;
    if (!gesture) {
      return;
    }

    pointermove(event);
    chamber.endGesture(gesture.release());
  }

  function click(event: MouseEvent): void {
    chamber.shiftHeld = event.shiftKey;

    if (event.button === 0 && !pointer.moved && !pointer.spaceHeld) {
      clickWithTool(chamber, chamber.tool, worldPosition(event), event.shiftKey);
    }
  }

  function dblclick(event: MouseEvent): void {
    doubleClick(chamber, pointerAt(event));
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
    chamber.shiftHeld = event.shiftKey;
    event.preventDefault();

    const file = [...(event.dataTransfer?.files ?? [])].find((candidate) => candidate.type.startsWith("image/"));
    if (file) {
      void placeImage(chamber, file, worldPosition(event));
    }
  }

  function run(command: KeyCommand, tool: Tool | undefined): void {
    switch (command) {
      case "hold-space":
        pointer.spaceHeld = true;
        break;
      case "finish-polygon":
        finishPolygon(chamber);
        break;
      case "abandon-polygon":
        chamber.abandonPolygon();
        break;
      case "edit-note":
        editSelectedNote();
        break;
      case "skip-note-edit":
        chamber.notes.cancelRequest();
        break;
      case "choose-tool":
        if (tool) {
          chamber.selectTool(tool);
        }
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
    chamber.shiftHeld = event.shiftKey;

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
      },
      { drawing: chamber.drawing !== null, tool: chamber.tool, noteSelected: selectedNote() !== null, noteFocusPending: chamber.notes.pending !== null },
    );

    if (action.preventDefault) {
      event.preventDefault();
    }

    if (action.command) {
      run(action.command, action.tool);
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
      void pasteImage(chamber, file, pointer.over ?? viewCentre());
    }
  }

  function keyup(event: KeyboardEvent): void {
    if (event.key === "Shift") {
      chamber.shiftHeld = false;
    }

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
    abandon: () => chamber.abandonGesture(),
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
      chamber.shiftHeld = false;
      pointer.spaceHeld = false;
    },
  };
}
