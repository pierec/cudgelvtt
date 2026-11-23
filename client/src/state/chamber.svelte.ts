// The chamber as one seat holds it: its copy of the committed state, kept by `Sync`, and what this seat alone holds
// around it (previews, selection, tool, view, notices). The browser comes in through its ports. Widgets read its
// runes; tools call it.

import { sentOps } from "../domain/batch";
import { copyOf, holdsImage, pasted } from "../domain/clipboard";
import type { Clipping } from "../domain/clipboard";
import { GRID_PERIOD } from "../domain/geometry";
import type { Objects } from "../domain/geometry";
import { changedProps, createPreview, previewedObjects } from "../domain/model";
import type { BoxKind, Preview, Style } from "../domain/model";
import type { PlayfulNotice } from "../domain/skull-notices";
import { createSkullSound } from "../domain/skull-sound";
import { newId } from "../domain/sync";
import { createView, viewScale } from "../domain/view";
import type { View } from "../domain/view";
import type { BoardObject, ObjectOpDraft, ObjectPatch, Point, Props } from "../domain/wire";
import { updateOf } from "../domain/wire";
import { handlesOf } from "../render/handles";
import type { Handle } from "../render/handles";
import { layout } from "../render/layout";
import type { RenderItem } from "../render/layout";
import type { LabelText } from "../render/paint";
import { POINT_DOT_RADIUS } from "../render/style";
import type { BoardChanged, OpShown, ToolChanged } from "./events";
import { Naming } from "./naming.svelte";
import { NoteEditor } from "./note-editor.svelte";
import { Notices } from "./notices.svelte";
import type { Notice } from "./notices.svelte";
import type { ChamberPorts, Storage } from "./ports";
import { reorderedZ } from "./reorder";
import { selectedObjects } from "./selected";
import { Selection } from "./selection.svelte";
import { createSignal } from "./signal";
import type { Listenable } from "./signal";
import { Sync } from "./sync.svelte";
import type { OpApplied, Settled } from "./sync.svelte";
import { installWiring } from "./wiring";

export type Tool = "pan" | "select" | "room" | "poi" | "note" | "line";

export const TOOLS: readonly Tool[] = ["pan", "select", "room", "poi", "note", "line"];

const PLACING_TOOLS: readonly Tool[] = ["room", "line", "note", "poi"];

export interface Drawing {
  kind: BoxKind;
  vertices: Point[];
}

export interface PointerAt {
  world: Point;
  client: Point;
}

// A gesture runs from a press to its release. `move` follows the pointer and may fill `preview`; `release`
// returns the ops the gesture comes to, none when it changed nothing, sent as one op ([SYNC-8], [SYNC-12]).
// `reshow` restates the preview when the board changes under it; `sizedId` names the object whose size it
// shows. A gesture without a preview takes over the press, which then does nothing else, unless it is `passive`.
export interface Gesture {
  preview?: Preview;
  passive?: boolean;
  sizedId?: string;
  reshow?: () => void;
  move(at: PointerAt): void;
  release(): ObjectOpDraft[];
}

// The rectangle a drag on empty board selects by, between the press and the pointer ([UI-36]).
export interface Marquee {
  from: Point;
  to: Point;
}

// An object and the patch a change gives it.
export interface Patching {
  object: BoardObject;
  patch: ObjectPatch;
}

// The gap between the size readout and the object it measures, in CSS pixels at every zoom.
const SIZE_READOUT_GAP = 16;

export class Chamber {
  readonly chamberPath: string;
  readonly sync: Sync;
  readonly notices: Notices<Notice>;
  readonly playful: Notices<PlayfulNotice>;
  readonly naming: Naming;
  readonly selection = new Selection();
  readonly notes: NoteEditor;
  readonly storage: Storage;

  tool = $state<Tool>("select");
  snapping = $state(true);
  drawing = $state.raw<Drawing | null>(null);
  marquee = $state.raw<Marquee | null>(null);
  // The stroke being drawn with the line tool, as drawn ([UI-16]).
  stroke = $state.raw<Point[] | null>(null);
  view = $state.raw<View>(createView());
  shown = $state.raw<Objects>(new Map());
  renderList = $state.raw<RenderItem[]>([]);
  toolStyles = $state.raw<Partial<Record<Tool, Style>>>({});

  shiftHeld = false;
  gesture: Gesture | null = null;
  previews: Preview[] = [];

  private readonly ports: ChamberPorts;
  private readonly layouts = createSignal<BoardChanged>();
  private readonly toolChanges = createSignal<ToolChanged>();
  private readonly opsShown = createSignal<OpShown>();
  private readonly resets = createSignal<void>();

  // Each applied op once the board shows it, and each snapshot once it replaced the board, for the animations.
  readonly opShown: Listenable<OpShown> = this.opsShown;
  readonly reset: Listenable<void> = this.resets;

  private readonly pendingDeletes = new Set<string>();

  constructor(chamberPath: string, ports: ChamberPorts) {
    this.chamberPath = chamberPath;
    this.ports = ports;
    this.storage = ports.storage;
    this.sync = new Sync(chamberPath, ports.fetch);
    this.naming = new Naming({
      rename: (name) => this.sync.rename(name),
      storage: ports.storage,
      refused: (code) => this.sync.refuse(code),
    });
    this.notes = new NoteEditor({
      note: (id) => {
        const object = this.shown.get(id);

        return object?.kind === "note" ? object : undefined;
      },
      commitText: (id, text) => this.commitProps(id, { text }),
    });
    this.notices = new Notices<Notice>(ports.timer);
    this.playful = new Notices<PlayfulNotice>(ports.timer);

    this.sync.opApplied.on((applied) => this.showOp(applied));
    this.sync.settled.on((settled) => this.opSettled(settled));
    this.sync.snapshot.on(() => {
      this.boardChanged();
      this.resets.emit();
    });

    installWiring({
      refused: this.sync.refused,
      presence: this.sync.presence,
      opApplied: this.sync.opApplied,
      settled: this.sync.settled,
      snapshot: this.sync.snapshot,
      opShown: this.opsShown,
      boardChanged: this.layouts,
      toolChanged: this.toolChanges,
      selection: this.selection,
      notes: this.notes,
      naming: this.naming,
      notices: this.notices,
      playful: this.playful,
      sound: createSkullSound(ports.clip),
    });
  }

  // The objects to show, laid out, with the previews over the model.
  refresh(): void {
    const shown = previewedObjects(this.sync.model.objects, this.previews);

    this.shown = shown === this.sync.model.objects ? new Map(shown) : shown;
    this.renderList = layout(this.shown, this.ports.measure, viewScale(this.view));
    this.layouts.emit({ shown: this.shown });
  }

  toolStyle(): Style {
    return this.toolStyles[this.tool] ?? {};
  }

  setToolStyle(tool: Tool, change: Style): void {
    this.toolStyles = { ...this.toolStyles, [tool]: { ...this.toolStyles[tool], ...change } };
  }

  // The board changed under whatever gesture is in progress, which may have to restate its preview.
  boardChanged(): void {
    this.refresh();

    if (this.gesture?.reshow) {
      this.gesture.reshow();
      this.refresh();
    }
  }

  entryOf(id: string): RenderItem | undefined {
    return this.renderList.find((entry) => entry.id === id);
  }

  // The handles of the one selected object, as drawn and as grabbed; none unless exactly one object is selected.
  handles(): Handle[] {
    const ids = this.selection.ids;
    const entry = ids.length === 1 ? this.entryOf(ids[0]!) : undefined;

    return entry ? handlesOf(entry, this.shown.get(entry.id)) : [];
  }

  // The grid period that what this member creates, moves or resizes now snaps to ([UI-8b]): a square, or 0 while they
  // have snapping off ([UI-8]).
  gestureGrid(): number {
    return this.snapping ? GRID_PERIOD : 0;
  }

  // A `point` POI's dot keeps its size on screen ([UI-31]), so a new zoom lays the board out again.
  changeView(change: (view: View) => void): void {
    const zoom = this.view.zoom;
    const view = { ...this.view };
    change(view);
    this.view = view;

    if (view.zoom !== zoom) {
      this.refresh();
    }
  }

  // The world radius of a `point` POI's dot at the current zoom ([UI-31d]).
  dotRadius(): number {
    return POINT_DOT_RADIUS / viewScale(this.view);
  }

  selectTool(tool: Tool): void {
    this.toolChanges.emit({ tool });
    this.abandonPolygon();
    this.tool = tool;
  }

  // A placing tool is one-shot: the select tool comes back once it has placed or selected an object, unless
  // Shift is held ([UI-24g], [UI-24h], [UI-24j]).
  returnToSelect(): void {
    if (!this.shiftHeld && PLACING_TOOLS.includes(this.tool)) {
      this.selectTool("select");
    }
  }

  abandonPolygon(): void {
    this.drawing = null;
  }

  // The size of the room or POI being drawn, or of any object being resized, as `<w> × <h>` in whole world units just below it ([UI-25],
  // [UI-25b], [UI-25c]), or null when no such gesture is under way ([UI-25d]).
  sizeReadout(): LabelText | null {
    const gesture = this.gesture;
    const id = gesture?.sizedId;
    const object = id === undefined ? undefined : this.shown.get(id);
    const entry = id === undefined ? undefined : this.entryOf(id);

    if (!id || !object || !entry || !gesture?.preview || !(gesture.preview.adds.has(id) || gesture.preview.patches.has(id))) {
      return null;
    }

    const bottom = Math.max(...entry.corners.map((corner) => corner.y));

    return { text: `${Math.round(object.w)} × ${Math.round(object.h)}`, x: entry.center.x, y: bottom + SIZE_READOUT_GAP / viewScale(this.view) };
  }

  beginGesture(gesture: Gesture): void {
    this.gesture = gesture;

    if (gesture.preview) {
      this.previews.push(gesture.preview);
    }
  }

  endGesture(issued: ObjectOpDraft[]): void {
    const preview = this.gesture?.preview;
    this.gesture = null;
    this.marquee = null;
    this.stroke = null;

    this.expectSelectionOnEcho(issued);
    const opId = this.sync.submitAction(issued);

    if (issued.some((op) => op.type === "add")) {
      this.returnToSelect();
    }

    if (preview) {
      preview.awaiting = new Set(opId === null ? [] : [opId]);
      this.dropSettledPreviews();
    }

    this.refresh();
  }

  abandonGesture(): void {
    if (this.gesture) {
      this.endGesture([]);
    }
  }

  // A preview outlives its gesture until every op the gesture issued is echoed or refused ([SYNC-7b]).
  private dropSettledPreviews(): boolean {
    const live = this.gesture?.preview;
    const kept = this.previews.filter((preview) => preview.awaiting.size > 0 || preview === live);
    const dropped = kept.length < this.previews.length;

    this.previews = kept;

    return dropped;
  }

  private expectSelectionOnEcho(ops: readonly ObjectOpDraft[]): void {
    this.selection.expectOnEcho(ops.flatMap((op) => (op.type === "add" ? [op.object.id] : [])));
  }

  // Sends the ops of one action and shows their effect until they are echoed or refused, as a gesture's preview does.
  submitPreviewed(ops: readonly ObjectOpDraft[], preview: Preview): void {
    const opId = this.sync.submitAction(ops);
    if (opId === null) {
      return;
    }

    this.expectSelectionOnEcho(ops);
    preview.awaiting.add(opId);
    this.previews.push(preview);
    this.boardChanged();
  }

  submitPatch(object: BoardObject, patch: ObjectPatch): void {
    this.submitPatches([{ object, patch }]);
  }

  // Patches several objects as one action ([SYNC-12]).
  submitPatches(changes: readonly Patching[]): void {
    const preview = createPreview();

    for (const { object, patch } of changes) {
      preview.patches.set(object.id, patch);
    }

    this.submitPreviewed(
      changes.map(({ object, patch }) => updateOf(object, patch)),
      preview,
    );
  }

  commitProps(id: string, change: object): void {
    const object = this.shown.get(id);
    if (!object) {
      return;
    }

    this.submitPatch(object, { props: changedProps<Props>(object.props, change) });
  }

  commitSize(id: string, field: "w" | "h", value: number): void {
    const object = this.shown.get(id);
    if (object) {
      this.submitPatch(object, { [field]: value });
    }
  }

  // Brings the selection above everything else, or sends it below, with a `z` patch per object in one action
  // ([OBJ-4d], [SYNC-12]).
  reorderSelection(toFront: boolean): void {
    const selected = selectedObjects(this.shown, this.selection.ids);
    const reordered = reorderedZ(selected, [...this.shown.values()], toFront);

    this.submitPatches(reordered.map(({ id, z }) => ({ object: selected.find((object) => object.id === id)!, patch: { z } })));
  }

  // Deletes the selection with one `delete` per object, in one action ([UI-7b], [SYNC-12]).
  deleteSelection(): void {
    const ids = this.selection.ids.filter((selected) => !this.pendingDeletes.has(selected));

    for (const id of ids) {
      this.pendingDeletes.add(id);
    }

    this.sync.submitAction(ids.map((id) => ({ type: "delete", id })));
  }

  // The selected objects as a copy; with nothing selected there is none and the clipboard stays ([UI-34], [UI-34c]).
  copySelection(): Clipping | null {
    return copyOf(this.selection.ids, this.shown);
  }

  // Duplicates the selection as a paste with no pointer: one grid step right and down, one undo step, and the
  // duplicates selected on echo ([UI-48], [UI-48c] to [UI-48f]). The copy comes from the model, never the system
  // clipboard ([UI-48b]).
  duplicateSelection(): void {
    const clipping = this.copySelection();
    if (clipping) {
      this.paste(clipping, this.chamberPath, null);
    }
  }

  // Adds a copy made in chamber `from` as new objects, one undo step selecting the pasted objects ([UI-34h],
  // [UI-34k]); a copy holding an image is refused in any other chamber, whose images it cannot reach ([UI-34n]).
  paste(clipping: Clipping, from: string, at: Point | null): void {
    if (from !== this.chamberPath && holdsImage(clipping)) {
      this.sync.refuse("image_from_another_chamber");
      return;
    }

    const paste = pasted(clipping, at, this.shown, this.gestureGrid(), newId);
    this.selection.expectOnEcho(paste.selection);

    this.sync.submitAction(paste.objects.map((object) => ({ type: "add", object })));
  }

  // The board shows an applied op laid out, with the render list from before it for the animations, before the op
  // settles.
  private showOp({ event, before, after, own }: OpApplied): void {
    const renderListBefore = this.renderList;

    this.boardChanged();
    this.opsShown.emit({ event, before, after, renderListBefore, own });
  }

  // A settled op's deletes are no longer in flight, and a preview awaiting nothing more is dropped ([SYNC-7b]).
  private opSettled({ op }: Settled): void {
    for (const sent of sentOps(op)) {
      if (sent.type === "delete") {
        this.pendingDeletes.delete(sent.id);
      }
    }

    for (const preview of this.previews) {
      preview.awaiting.delete(op.op_id);
    }

    if (this.dropSettledPreviews()) {
      this.boardChanged();
    }
  }

  // Without a valid session the chamber page is the join form, which leads back to the board once joined.
  rejoin(): void {
    this.ports.navigate(this.chamberPath);
  }
}

export function createChamber(chamberPath: string, ports: ChamberPorts): Chamber {
  return new Chamber(chamberPath, ports);
}
