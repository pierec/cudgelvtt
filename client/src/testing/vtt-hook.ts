// The read-only test seam `window.__vtt` ([UI-13]): every getter returns a plain copy, never live board state.

import { worldToScreen } from "../domain/view";
import type { Point } from "../domain/wire";
import type { BoardStore } from "../state/board.svelte";

declare global {
  interface Window {
    __vtt?: unknown;
  }
}

export function installVttHook(store: BoardStore): void {
  const seam = {
    get model() {
      return structuredClone({ objects: [...store.model.objects.values()], meta: store.model.meta });
    },
    get renderList() {
      return structuredClone(store.renderList);
    },
    get notices() {
      return structuredClone(store.notices);
    },
    get presenceNotices() {
      return structuredClone(store.presenceNotices);
    },
    get undoDepth() {
      return store.history.undoDepth();
    },
    get redoDepth() {
      return store.history.redoDepth();
    },
    get selection() {
      return [...store.selection];
    },
    get tool() {
      return store.tool;
    },
    get view() {
      return { ...store.view };
    },
    get snapping() {
      return store.snapping;
    },
    get sizeReadout() {
      return store.sizeReadout();
    },
    get drawing() {
      return store.drawing ? structuredClone(store.drawing.vertices) : null;
    },
    get reader() {
      const view = store.readingView();

      return view ? structuredClone({ id: view.id, editing: view.editing, size: view.size, lines: view.lines }) : null;
    },
    worldToScreen: (x: number, y: number): Point => worldToScreen(store.view, x, y),
  };

  Object.defineProperty(window, "__vtt", { value: Object.freeze(seam), writable: false, configurable: false });
}
