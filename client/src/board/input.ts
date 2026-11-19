// Pointer, wheel, drop and keyboard input on the board, turned into tools and gestures.

import { CLIPPING_TYPE, clippingFrom, clippingText } from "../domain/clipboard";
import { resetZoom, screenToWorld, zoomAt } from "../domain/view";
import type { Point } from "../domain/wire";
import type { BoardStore, PointerAt, Tool } from "../state/board.svelte";
import { clickWithTool, doubleClick, finishPolygon, pasteImage, placeImage } from "./tools/clicks";
import { panGesture, toolGesture } from "./tools/gestures";
import { keyDown } from "./tools/keys";
import type { KeyCommand } from "./tools/keys";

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
export function resetZoomOf(store: BoardStore, canvas: HTMLCanvasElement): void {
  store.changeView((view) => resetZoom(view, canvas.clientWidth / 2, canvas.clientHeight / 2));
}

export function createInput(store: BoardStore, canvas: HTMLCanvasElement): BoardInput {
  const pointer = { pressedAt: null as Point | null, moved: false, spaceHeld: false, over: null as Point | null };

  function canvasPosition(event: MouseEvent): Point {
    const box = canvas.getBoundingClientRect();

    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  function worldPosition(event: MouseEvent): Point {
    const at = canvasPosition(event);

    return screenToWorld(store.view, at.x, at.y);
  }

  function pointerAt(event: MouseEvent): PointerAt {
    return { world: worldPosition(event), client: { x: event.clientX, y: event.clientY } };
  }

  function gestureFor(event: PointerEvent): ReturnType<typeof toolGesture> {
    if (event.button === 1 || event.button === 2 || (event.button === 0 && pointer.spaceHeld)) {
      return panGesture(store, pointerAt(event));
    }

    return event.button === 0 ? toolGesture(store, store.tool, pointerAt(event)) : null;
  }

  function pointerdown(event: PointerEvent): void {
    store.shiftHeld = event.shiftKey;

    if (store.gesture) {
      return;
    }

    store.finishNote();

    pointer.moved = false;
    pointer.pressedAt = { x: event.clientX, y: event.clientY };

    const gesture = gestureFor(event);
    if (!gesture) {
      return;
    }

    store.beginGesture(gesture);
    canvas.setPointerCapture(event.pointerId);

    if (!gesture.preview && !gesture.passive) {
      event.preventDefault();
    }
  }

  function pointermove(event: PointerEvent): void {
    pointer.over = worldPosition(event);

    const gesture = store.gesture;
    const pressed = pointer.pressedAt;
    if (!gesture || (pressed && event.clientX === pressed.x && event.clientY === pressed.y && !pointer.moved)) {
      return;
    }

    pointer.moved = true;
    gesture.move(pointerAt(event));

    if (gesture.preview) {
      store.refresh();
    }
  }

  function pointerup(event: PointerEvent): void {
    store.shiftHeld = event.shiftKey;

    const gesture = store.gesture;
    if (!gesture) {
      return;
    }

    pointermove(event);
    store.endGesture(gesture.release());
  }

  function click(event: MouseEvent): void {
    store.shiftHeld = event.shiftKey;

    if (event.button === 0 && !pointer.moved && !pointer.spaceHeld) {
      clickWithTool(store, store.tool, worldPosition(event), event.shiftKey);
    }
  }

  function dblclick(event: MouseEvent): void {
    doubleClick(store, pointerAt(event));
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
    store.changeView((view) => zoomAt(view, at.x, at.y, wheelPixels(event)));
  }

  function drop(event: DragEvent): void {
    store.shiftHeld = event.shiftKey;
    event.preventDefault();

    const file = [...(event.dataTransfer?.files ?? [])].find((candidate) => candidate.type.startsWith("image/"));
    if (file) {
      void placeImage(store, file, worldPosition(event));
    }
  }

  function run(command: KeyCommand, tool: Tool | undefined): void {
    switch (command) {
      case "hold-space":
        pointer.spaceHeld = true;
        break;
      case "finish-polygon":
        finishPolygon(store);
        break;
      case "abandon-polygon":
        store.abandonPolygon();
        break;
      case "edit-note":
        editSelectedNote();
        break;
      case "skip-note-edit":
        store.noteFocus = null;
        store.noteCaret = null;
        break;
      case "drop-style":
        store.brushStyle = null;
        break;
      case "choose-tool":
        if (tool) {
          store.selectTool(tool);
        }
        break;
      case "delete":
        store.deleteSelection();
        break;
      case "undo":
        store.undo();
        break;
      case "redo":
        store.redo();
        break;
      case "duplicate":
        store.duplicateSelection();
        break;
    }
  }

  function editSelectedNote(): void {
    const id = selectedNote();
    if (id !== null) {
      store.focusNoteText(id);
    }
  }

  function selectedNote(): string | null {
    const [only, ...others] = store.selectedObjects();

    return only?.kind === "note" && others.length === 0 ? only.id : null;
  }

  function keydown(event: KeyboardEvent): void {
    store.shiftHeld = event.shiftKey;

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
      { drawing: store.drawing !== null, tool: store.tool, noteSelected: selectedNote() !== null, noteFocusPending: store.noteFocus !== null },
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

    const clipping = store.copySelection();
    if (clipping && event.clipboardData) {
      event.clipboardData.setData(CLIPPING_TYPE, clippingText(clipping, store.chamberPath));
      event.preventDefault();
    }
  }

  function viewCentre(): Point {
    return screenToWorld(store.view, canvas.clientWidth / 2, canvas.clientHeight / 2);
  }

  function pasteClipping(text: string): boolean {
    const copied = clippingFrom(text);
    if (copied) {
      store.paste(copied.clipping, copied.chamber, pointer.over);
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
      void pasteImage(store, file, pointer.over ?? viewCentre());
    }
  }

  function keyup(event: KeyboardEvent): void {
    if (event.key === "Shift") {
      store.shiftHeld = false;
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
    abandon: () => store.abandonGesture(),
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
      store.shiftHeld = false;
      pointer.spaceHeld = false;
    },
  };
}
