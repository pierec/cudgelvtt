// The chamber as this seat shows it: the committed objects with this seat's previews over them, laid out at this seat's
// view. It knows nothing of the selection.

import type { Objects } from "../domain/geometry";
import { previewedObjects } from "../domain/model";
import type { Preview } from "../domain/model";
import { createView, resetZoom, viewScale, zoomByFactor } from "../domain/view";
import type { View } from "../domain/view";
import { unconfirmedMarks } from "../domain/unconfirmed";
import type { UnconfirmedMarks, UnconfirmedWork } from "../domain/unconfirmed";
import type { OpEvent } from "../domain/wire";
import { createLayout } from "../render/layout";
import type { Layout, MarkerLooks, RenderItem, TextMeasure } from "../render/layout";
import { POINT_DOT_RADIUS } from "../render/style";
import { createEmitter, unsubscribeAll } from "./emitter";
import type { Listenable, Unsubscribe } from "./emitter";
import type { Sync } from "./sync.svelte";

// An op as the board shows it: the objects `before` and `after` it, the render list laid out before it, and whether the
// op is this seat's own.
export interface OpShown {
  event: OpEvent;
  before: Objects;
  after: Objects;
  renderListBefore: readonly RenderItem[];
  own: boolean;
}

// The board laid out again, showing `shown`.
export interface BoardChanged {
  shown: Objects;
}

// What the board needs of `Sync`: the committed model and the events that change it.
export type BoardSync = Pick<Sync, "model" | "opApplied" | "snapshot">;

// The preview of the gesture under way, and how it restates itself over a board that changed under it.
interface HeldPreview {
  preview: Preview;
  reshow?: () => void;
}

// The size in CSS pixels of the canvas the view is drawn in.
interface CanvasSize {
  width: number;
  height: number;
}

export class Board {
  #shown = $state.raw<Objects>(new Map());
  #renderList = $state.raw<RenderItem[]>([]);
  #view = $state.raw<View>(createView());

  private readonly sync: BoardSync;
  private readonly layout: Layout;
  private previews: Preview[] = [];
  private held: HeldPreview | null = null;
  // Previews shown until they are dropped, whatever op settles.
  private readonly kept = new Set<Preview>();
  private readonly unsubscribe: Unsubscribe;

  private readonly changes = createEmitter<BoardChanged>();
  private readonly opsShown = createEmitter<OpShown>();
  private readonly resets = createEmitter<void>();

  // Each layout, each applied op once the board shows it, and each snapshot once it replaced the board.
  readonly changed: Listenable<BoardChanged> = this.changes;
  readonly opShown: Listenable<OpShown> = this.opsShown;
  readonly reset: Listenable<void> = this.resets;

  // `markers` gives how each image shown as a drop-point marker is laid out.
  constructor(sync: BoardSync, textMeasure: TextMeasure, markers?: MarkerLooks) {
    this.sync = sync;
    this.layout = createLayout(textMeasure, markers);

    this.unsubscribe = unsubscribeAll([
      sync.opApplied.on(({ event, before, after, own }) => this.showOp({ event, before, after, own })),
      sync.snapshot.on(() => {
        this.changedUnderGesture();
        this.resets.emit();
      }),
    ]);
  }

  // The board no longer follows the sync.
  dispose(): void {
    this.unsubscribe();
  }

  get shown(): Objects {
    return this.#shown;
  }

  get renderList(): RenderItem[] {
    return this.#renderList;
  }

  get view(): View {
    return this.#view;
  }

  // Lays the board out again, as when the gesture's preview moved or the fonts it measures with arrived.
  refresh(): void {
    const shown = previewedObjects(this.sync.model.objects, this.previews);

    this.#shown = shown === this.sync.model.objects ? new Map(shown) : shown;
    this.#renderList = this.layout(this.#shown, viewScale(this.#view));
    this.changes.emit({ shown: this.#shown });
  }

  // Shows the effect of op `opId` until it is echoed or refused ([SYNC-7b]).
  addPreview(preview: Preview, opId: string): void {
    preview.awaiting.add(opId);
    this.previews.push(preview);
    this.changedUnderGesture();
  }

  // Shows the preview of the gesture under way, which `reshow` restates whenever the board changes under it.
  holdPreview(preview: Preview, reshow?: () => void): void {
    this.held = { preview, reshow };
    this.previews.push(preview);
  }

  // Shows `preview` until `dropPreview` drops it.
  keepPreview(preview: Preview): void {
    this.kept.add(preview);
    this.previews.push(preview);
    this.changedUnderGesture();
  }

  dropPreview(preview: Preview): void {
    this.kept.delete(preview);
    this.previews = this.previews.filter((each) => each !== preview);
    this.changedUnderGesture();
  }

  // The gesture ended: its preview stays until op `opId` is echoed or refused, or goes at once when it sent none
  // ([SYNC-7b]).
  releasePreview(preview: Preview, opId: string | null): void {
    if (this.held?.preview === preview) {
      this.held = null;
    }

    preview.awaiting = new Set(opId === null ? [] : [opId]);
    this.dropSettledPreviews();
    this.refresh();
  }

  // Op `opId` was echoed or refused, so a preview awaiting nothing more is dropped ([SYNC-7b]).
  settle(opId: string): void {
    for (const preview of this.previews) {
      preview.awaiting.delete(opId);
    }

    if (this.dropSettledPreviews()) {
      this.changedUnderGesture();
    }
  }

  // The objects as shown without `preview`, which a gesture reads to restate its own preview.
  boardWithout(preview: Preview): Objects {
    return previewedObjects(
      this.sync.model.objects,
      this.previews.filter((each) => each !== preview),
    );
  }

  // The objects the board marks for unconfirmed ops, held note text and image adds ([UI-71] to [UI-73]), and for
  // unconfirmed reverts, which `reverting` gives the steps of ([UI-71h]).
  marks(work: Omit<UnconfirmedWork, "objects" | "previews">): UnconfirmedMarks {
    return unconfirmedMarks({ ...work, objects: this.#shown, previews: this.previews });
  }

  entryOf(id: string): RenderItem | undefined {
    return this.#renderList.find((entry) => entry.id === id);
  }

  // A `point` POI's dot keeps its size on screen ([UI-31]), so a new zoom lays the board out again.
  changeView(change: (view: View) => void): void {
    const zoom = this.#view.zoom;
    const view = { ...this.#view };
    change(view);
    this.#view = view;

    if (view.zoom !== zoom) {
      this.refresh();
    }
  }

  // Back to 100% around the middle of the canvas ([UI-1b]).
  resetZoom({ width, height }: CanvasSize): void {
    this.changeView((view) => resetZoom(view, width / 2, height / 2));
  }

  // Zoom around the middle of the canvas by a fixed factor ([UI-77b], [UI-77c]).
  zoomByFactor({ width, height }: CanvasSize, factor: number): void {
    this.changeView((view) => zoomByFactor(view, width / 2, height / 2, factor));
  }

  scale(): number {
    return viewScale(this.#view);
  }

  // The world radius of a `point` POI's dot at the current zoom ([UI-31d]).
  dotRadius(): number {
    return POINT_DOT_RADIUS / this.scale();
  }

  // The gesture's preview is restated over the board as it now lays out, which it may read, and laid out again.
  private changedUnderGesture(): void {
    this.refresh();

    if (this.held?.reshow) {
      this.held.reshow();
      this.refresh();
    }
  }

  // A preview outlives its gesture until every op the gesture issued is echoed or refused ([SYNC-7b]).
  private dropSettledPreviews(): boolean {
    const live = this.held?.preview;
    const kept = this.previews.filter((preview) => preview.awaiting.size > 0 || preview === live || this.kept.has(preview));
    const dropped = kept.length < this.previews.length;

    this.previews = kept;

    return dropped;
  }

  // The board shows an applied op laid out, with the render list from before it for the animations, before the op
  // settles.
  private showOp({ event, before, after, own }: Omit<OpShown, "renderListBefore">): void {
    const renderListBefore = this.#renderList;

    this.changedUnderGesture();
    this.opsShown.emit({ event, before, after, renderListBefore, own });
  }
}
