// The read-only test seam `window.__vtt` ([UI-13]): every getter returns a plain copy, never live board state.

import { worldToScreen } from "../domain/view";
import type { Point } from "../domain/wire";
import type { Chamber } from "../state/chamber.svelte";

declare global {
  interface Window {
    __vtt?: unknown;
  }
}

export function installVttHook(chamber: Chamber): void {
  const seam = {
    get model() {
      return structuredClone({ objects: [...chamber.sync.model.objects.values()], meta: chamber.sync.model.meta });
    },
    get renderList() {
      return structuredClone(chamber.board.renderList);
    },
    get notices() {
      return structuredClone(chamber.notices.items);
    },
    get presenceNotices() {
      return chamber.playful.items.map((notice) => ("status" in notice && notice.status === "beckon" ? { name: notice.name, text: notice.text, status: notice.status, own: notice.own } : structuredClone(notice)));
    },
    get beckons() {
      return chamber.beckons.lights.map(({ name, target, own }) => ({ name, id: target.id ?? null, x: target.x, y: target.y, w: target.w, h: target.h, own }));
    },
    get undoDepth() {
      return chamber.sync.undoDepth();
    },
    get redoDepth() {
      return chamber.sync.redoDepth();
    },
    get selection() {
      return [...chamber.selection.ids];
    },
    get tool() {
      return chamber.interaction.tool;
    },
    get view() {
      return { ...chamber.board.view };
    },
    get grid() {
      return { ...chamber.interaction.guide };
    },
    get snapping() {
      return chamber.interaction.snapping;
    },
    get handles() {
      return chamber.interaction.handles().map(({ at }) => ({ x: at.x, y: at.y }));
    },
    get sizeReadout() {
      return chamber.interaction.sizeReadout();
    },
    get ruler() {
      const shown = chamber.interaction.ruler();

      return shown ? structuredClone(shown) : null;
    },
    get drawing() {
      const drawing = chamber.interaction.drawing;

      return drawing ? structuredClone(drawing.vertices) : null;
    },
    get unconfirmed() {
      const { changed, deleting } = chamber.marks();

      return { count: chamber.unconfirmedOps.count + chamber.pendingImages.count, changed: [...changed], deleting: [...deleting] };
    },
    worldToScreen: (x: number, y: number): Point => worldToScreen(chamber.board.view, x, y),
  };

  Object.defineProperty(window, "__vtt", { value: Object.freeze(seam), writable: false, configurable: false });
}
