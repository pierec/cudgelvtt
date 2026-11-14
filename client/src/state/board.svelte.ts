// One tab's board: the committed model and what this tab alone holds around it (previews, selection, tool,
// view, notices), the op queue, the undo history and the event stream. Widgets read its runes; tools call it.

import { copyOf, holdsImage, pasted } from "../domain/clipboard";
import type { Clipping } from "../domain/clipboard";
import type { Objects } from "../domain/geometry";
import { createHistory } from "../domain/history";
import type { History, Outcome } from "../domain/history";
import { applyOpEvent, applyPresence, applySnapshot, changedProps, createModel, createPreview, ownName, previewedObjects } from "../domain/model";
import type { BoxKind, Model, Preview, Style } from "../domain/model";
import { createOpQueue, keepEventStream, newId, postName } from "../domain/sync";
import type { OpQueue, StreamKeeper } from "../domain/sync";
import { createView } from "../domain/view";
import type { View } from "../domain/view";
import type { BoardObject, ChamberMeta, ObjectPatch, OpDraft, OpEvent, Peer, Point, Props, SubmittedOp } from "../domain/wire";
import { updateOf } from "../domain/wire";
import { changesOf, createHighlights, moveOffset } from "../render/highlight";
import type { Highlights } from "../render/highlight";
import { layout } from "../render/layout";
import type { Measure, RenderItem } from "../render/layout";
import type { LabelText } from "../render/paint";
import { POINT_DOT_RADIUS } from "../render/style";
import { reorderedZ } from "./reorder";
import { INVALID_DISPLAY_NAME, isLostSoul, isValidDisplayName, nameRefusalMessage, rememberName, rememberedName } from "./naming";

export type Tool = "pan" | "select" | "room" | "poi" | "note" | "line" | "paintbrush";

export const TOOLS: readonly Tool[] = ["pan", "select", "room", "poi", "note", "line", "paintbrush"];

const PLACING_TOOLS: readonly Tool[] = ["room", "line", "note", "poi"];

// The state of the event stream: `disconnected` while it is down, and `resyncing` from its return until the
// snapshot arrives.
export type Connection = "connecting" | "connected" | "disconnected" | "resyncing";

export interface Notice {
  code: string;
  message: string;
}

export interface Drawing {
  kind: BoxKind;
  vertices: Point[];
}

export interface PointerAt {
  world: Point;
  client: Point;
}

// A gesture runs from a press to its release. `move` follows the pointer and may fill `preview`; `release`
// returns the ops the gesture comes to, none when it changed nothing. `reshow` restates the preview when the
// board changes under it; `sizedId` names the room or POI whose size it shows.
export interface Gesture {
  preview?: Preview;
  sizedId?: string;
  reshow?: () => void;
  move(at: PointerAt): void;
  release(): OpDraft[];
}

export interface NamePrompt {
  open: boolean;
  name: string;
  refusal: string;
}

export interface NoteEdit {
  id: string;
  original: string;
}

const NOTICE_MS = 6000;
const SESSION_REFUSAL = "invalid_session";
const DISCARDED_STEP_MESSAGE = "Cannot undo.";
const SIZE_READOUT_GAP = 16;

const REFUSAL_MESSAGES: Record<string, string> = {
  [SESSION_REFUSAL]: "Your session has ended; rejoin to keep editing.",
  object_quota_exceeded: "The board holds as many objects as it may.",
  image_quota_exceeded: "The chamber holds as many images as it may.",
  image_from_another_chamber: "That image belongs to another chamber and cannot be pasted here.",
  image_too_large: "That image is too large.",
  payload_too_large: "That change is too large.",
};

export class BoardStore {
  readonly chamberPath: string;
  readonly model: Model = createModel();
  readonly ops: OpQueue;
  readonly history: History;

  tool = $state<Tool>("select");
  snapping = $state(true);
  selection = $state.raw<string[]>([]);
  notices = $state.raw<Notice[]>([]);
  connection = $state<Connection>("connecting");
  drawing = $state.raw<Drawing | null>(null);
  view = $state.raw<View>(createView());
  meta = $state.raw<ChamberMeta>(this.model.meta);
  peers = $state.raw<Peer[]>([]);
  shown = $state.raw<Objects>(new Map());
  renderList = $state.raw<RenderItem[]>([]);
  rejoinOpen = $state(false);
  namePrompt = $state.raw<NamePrompt>({ open: false, name: "", refusal: "" });
  noteEdit = $state.raw<NoteEdit | null>(null);
  noteText = $state("");
  toolStyles = $state.raw<Partial<Record<Tool, Style>>>({});

  canvas: HTMLCanvasElement | null = null;
  shiftHeld = false;
  brushStyle: Style | null = null;
  gesture: Gesture | null = null;
  previews: Preview[] = [];
  readonly highlights: Highlights = createHighlights();

  private readonly measure: Measure;
  private readonly pendingDeletes = new Set<string>();
  private readonly selectOnEcho = new Set<string>();
  private stream: StreamKeeper | null = null;
  private synced = false;
  private handledLostSoul = "";
  private naming = false;

  constructor(chamberPath: string, measure: Measure) {
    this.chamberPath = chamberPath;
    this.measure = measure;
    this.ops = createOpQueue(`${chamberPath}/ops`, (op, outcome) => this.opSettled(op, outcome));
    this.history = createHistory({
      send: (op) => this.ops.submit(op),
      onDiscarded: () => this.notify(DISCARDED_STEP_MESSAGE),
    });
  }

  // The objects to show, laid out, with the previews over the model; the selection keeps only what is shown.
  refresh(): void {
    const shown = previewedObjects(this.model.objects, this.previews);

    this.meta = this.model.meta;
    this.shown = shown === this.model.objects ? new Map(shown) : shown;
    this.renderList = layout(this.shown, this.measure, this.view.zoom);

    if (this.selection.some((id) => !this.shown.has(id))) {
      this.selection = this.selection.filter((id) => this.shown.has(id));
    }

    if (this.noteEdit && !this.shown.has(this.noteEdit.id)) {
      this.noteEdit = null;
    }
  }

  toolStyle(): Style {
    return this.toolStyles[this.tool] ?? {};
  }

  setToolStyle(tool: Tool, change: Style): void {
    this.toolStyles = { ...this.toolStyles, [tool]: { ...this.toolStyles[tool], ...change } };
  }

  // Marks what a live op changed. Another member's new objects fade in and moved ones slide over from where they
  // were; this tab's own ops, already previewed in place, only get a faint halo.
  private highlightChanges(event: OpEvent, before: string[], previous: BoardObject | undefined): void {
    const { changed, removed } = changesOf(event, before, this.model.objects);
    const own = event.client_id === this.model.clientId;
    const strength = own ? "own" : "full";
    const now = performance.now();

    const gone = new Set(removed);
    for (const item of this.renderList.filter((entry) => gone.has(entry.id))) {
      this.highlights.ghost(item, strength, now);
    }

    if (!own && event.op.type === "update") {
      const offset = moveOffset(previous, event.op.patch);
      const origin = this.entryOf(event.op.id);
      if (offset && origin) {
        this.highlights.ghost(origin, strength, now);
        this.highlights.slide(origin.id, offset, now);
      }
    }

    for (const id of changed) {
      if (!own && event.op.type === "add" && event.op.object.id === id) {
        this.highlights.appear(id, now);
      } else {
        this.highlights.mark(id, strength, now);
      }
    }
  }

  // The board changed under whatever gesture is in progress, which may have to restate its preview.
  boardChanged(): void {
    this.refresh();

    if (this.gesture?.reshow) {
      this.gesture.reshow();
      this.refresh();
    }
  }

  selectedObjects(): BoardObject[] {
    return this.selection.map((id) => this.shown.get(id)).filter((object): object is BoardObject => object !== undefined);
  }

  entryOf(id: string): RenderItem | undefined {
    return this.renderList.find((entry) => entry.id === id);
  }

  // The grid period that what this member creates, moves or resizes now snaps to ([UI-8b]), or 0 while they have
  // snapping off ([UI-8]). A gesture asks once at its press, so a period changed meanwhile applies from the next
  // gesture and moves nothing already placed ([OBJ-3b]).
  gestureGrid(): number {
    return this.snapping ? this.model.meta.grid_period : 0;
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
    return POINT_DOT_RADIUS / this.view.zoom;
  }

  selectTool(tool: Tool): void {
    this.finishNote();
    this.abandonPolygon();
    this.tool = tool;
    this.brushStyle = null;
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

  // The size of the room or POI being drawn or resized, as `<w> × <h>` in whole world units just below it ([UI-25],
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

    return { text: `${Math.round(object.w)} × ${Math.round(object.h)}`, x: entry.center.x, y: bottom + SIZE_READOUT_GAP };
  }

  beginGesture(gesture: Gesture): void {
    this.gesture = gesture;

    if (gesture.preview) {
      this.previews.push(gesture.preview);
    }
  }

  endGesture(issued: OpDraft[]): void {
    const preview = this.gesture?.preview;
    this.gesture = null;

    const opIds = issued.map((op) => {
      this.expectSelectionOnEcho(op);
      return this.submitAction(op);
    });

    if (issued.some((op) => op.type === "add")) {
      this.returnToSelect();
    }

    if (preview) {
      preview.awaiting = new Set(opIds);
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

  // An op of a user action: every one sent while handling the same event is one undo step ([UNDO-3]).
  submitAction(op: OpDraft): string {
    const opId = this.ops.submit(op);
    this.history.action(opId);

    return opId;
  }

  submitMeta(patch: Partial<ChamberMeta>): void {
    this.ops.submit({ type: "meta", patch });
  }

  clearBoard(): void {
    this.ops.submit({ type: "clear" });
  }

  private expectSelectionOnEcho(op: OpDraft): void {
    if (op.type === "add") {
      this.selectOnEcho.add(op.object.id);
    }
  }

  // Sends an op and shows its effect until it is echoed or refused, as a gesture's preview does.
  submitPreviewed(op: OpDraft, preview: Preview): void {
    this.expectSelectionOnEcho(op);
    preview.awaiting.add(this.submitAction(op));
    this.previews.push(preview);
    this.boardChanged();
  }

  submitPatch(object: BoardObject, patch: ObjectPatch): void {
    const preview = createPreview();

    preview.patches.set(object.id, patch);
    this.submitPreviewed(updateOf(object, patch), preview);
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

  // Brings the selection above everything else, or sends it below, as one `z` patch per object ([OBJ-4d]).
  reorderSelection(toFront: boolean): void {
    const selected = this.selectedObjects();

    for (const { id, z } of reorderedZ(selected, [...this.shown.values()], toFront)) {
      this.submitPatch(selected.find((object) => object.id === id)!, { z });
    }
  }

  deleteSelection(): void {
    for (const id of this.selection.filter((selected) => !this.pendingDeletes.has(selected))) {
      this.pendingDeletes.add(id);
      this.submitAction({ type: "delete", id });
    }
  }

  // The one selected object as a copy; with any other selection there is none and the clipboard stays ([UI-34],
  // [UI-34c]).
  copySelection(): Clipping | null {
    const [only, ...others] = this.selection;

    return only !== undefined && others.length === 0 ? copyOf(only, this.shown) : null;
  }

  // Adds a copy made in chamber `from` as new objects, one undo step selecting the copy alone ([UI-34h], [UI-34k]);
  // a copy holding an image is refused in any other chamber, whose images it cannot reach ([UI-34n]).
  paste(clipping: Clipping, from: string, at: Point | null): void {
    if (from !== this.chamberPath && holdsImage(clipping)) {
      this.refused("image_from_another_chamber");
      return;
    }

    const [copy, ...children] = pasted(clipping, at, this.shown, this.gestureGrid(), this.model.meta.grid_period, newId);
    this.selectOnEcho.add(copy.id);
    for (const object of [copy, ...children]) {
      this.submitAction({ type: "add", object });
    }
  }

  undo(): void {
    this.history.undo();
  }

  redo(): void {
    this.history.redo();
  }

  openNote(id: string): void {
    const object = this.shown.get(id);
    if (!object || object.kind !== "note" || this.noteEdit?.id === id) {
      return;
    }

    this.finishNote();

    const text = String(object.props?.text ?? "");
    this.noteText = text;
    this.noteEdit = { id, original: text };
  }

  // Ends the note edit, or only `edit` when given; an edit that changed the text is committed, one whose note is gone
  // is dropped.
  finishNote(edit: NoteEdit | null = this.noteEdit): void {
    if (!edit || edit !== this.noteEdit) {
      return;
    }

    const text = this.noteText;
    this.noteEdit = null;

    if (this.shown.has(edit.id) && text !== edit.original) {
      this.commitProps(edit.id, { text });
    }
  }

  // Every refused op or upload leaves a notice for a while ([UI-11], [MEM-2]); a refused session also opens the
  // rejoin overlay over the board ([CHAM-6b]).
  refused(code: string): void {
    this.notify(REFUSAL_MESSAGES[code] ?? `The change was refused: ${code}.`, code);

    if (code === SESSION_REFUSAL) {
      this.rejoinOpen = true;
    }
  }

  notify(message: string, code = ""): void {
    const notice = { code, message };

    this.notices = [...this.notices, notice];

    setTimeout(() => {
      this.notices = this.notices.filter((shown) => shown !== notice);
    }, NOTICE_MS);
  }

  private opSettled(op: SubmittedOp, outcome: Required<Outcome>): void {
    this.history.settled(op, outcome);

    if (outcome.refusal !== null) {
      this.refused(outcome.refusal);
    } else if (outcome.unsent) {
      this.connectionLost();
    }

    if (op.type === "delete") {
      this.pendingDeletes.delete(op.id);
    }

    if (op.type === "add") {
      this.selectOnEcho.delete(op.object.id);
    }

    for (const preview of this.previews) {
      preview.awaiting.delete(op.op_id);
    }

    if (this.dropSettledPreviews()) {
      this.boardChanged();
    }
  }

  // A request the server never answered means the connection is lost even if the event stream looks open, so the
  // stream is dropped and reopened to resync from a fresh snapshot.
  connectionLost(): void {
    this.stream?.drop();
  }

  openNamePrompt(name = ""): void {
    this.namePrompt = { open: true, name, refusal: "" };
  }

  closeNamePrompt(): void {
    this.namePrompt = { ...this.namePrompt, open: false };
  }

  private refuseName(message: string): void {
    this.namePrompt = { ...this.namePrompt, refusal: message };
  }

  renameSelf(): void {
    this.openNamePrompt(ownName(this.model));
  }

  // A member entering under a lost-soul name takes the remembered name, or is asked for one ([UI-14]); each
  // lost-soul name is handled once, so a dismissed prompt does not come back when the stream reconnects.
  private nameOnEntry(): void {
    const name = ownName(this.model);
    if (!isLostSoul(name) || name === this.handledLostSoul) {
      return;
    }

    this.handledLostSoul = name;

    const remembered = rememberedName();
    if (remembered === "") {
      this.openNamePrompt();
    } else {
      void this.takeName(remembered, false);
    }
  }

  // A name answered in the prompt is refused inside it ([UI-14d]); a refused remembered name opens the prompt.
  async takeName(name: string, prompted: boolean): Promise<void> {
    if (this.naming) {
      return;
    }

    const refusal = isValidDisplayName(name) ? await this.requestName(name) : INVALID_DISPLAY_NAME;

    if (refusal === null) {
      rememberName(name);
      this.closeNamePrompt();
    } else if (refusal === SESSION_REFUSAL) {
      this.closeNamePrompt();
      this.refused(refusal);
    } else {
      if (!prompted) {
        this.openNamePrompt();
      }
      this.refuseName(nameRefusalMessage(refusal));
    }
  }

  private async requestName(name: string): Promise<string | null> {
    this.naming = true;
    try {
      return await postName(`${this.chamberPath}/name`, name);
    } finally {
      this.naming = false;
    }
  }

  // Without a valid session the chamber page is the join form, which leads back to the board once joined.
  rejoin(): void {
    location.assign(this.chamberPath);
  }

  // Keeps the event stream open; the board stays as last known while it is down ([SYNC-6], [SYNC-9b]).
  connect(): void {
    this.stream = keepEventStream(
      `${this.chamberPath}/events`,
      {
        snapshot: (snapshot) => {
          if (this.synced) {
            this.history.supersedeAll();
          }

          this.synced = true;
          this.highlights.reset();
          applySnapshot(this.model, snapshot);
          this.ops.resync(snapshot.seq);
          this.peers = this.model.peers;
          this.connection = "connected";
          this.boardChanged();
          this.nameOnEntry();
        },

        presence: (presence) => {
          applyPresence(this.model, presence);
          this.peers = this.model.peers;
        },

        op: (event) => {
          this.history.observe(event, this.model.objects);
          const before = [...this.model.objects.keys()];
          const previous = event.op.type === "update" ? this.model.objects.get(event.op.id) : undefined;
          applyOpEvent(this.model, event);
          this.highlightChanges(event, before, previous);
          if (event.op.type === "clear") {
            this.history.clear();
          }

          if (event.op.type === "add" && this.selectOnEcho.delete(event.op.object.id)) {
            this.selection = [event.op.object.id];
          }

          this.ops.acknowledge(event.op.op_id);
          this.boardChanged();
        },
      },
      {
        opened: () => {
          if (this.connection === "disconnected") {
            this.connection = "resyncing";
          }
        },
        disconnected: () => {
          this.connection = "disconnected";
        },
        refused: () => {
          this.rejoinOpen = true;
        },
      },
    );
  }
}
