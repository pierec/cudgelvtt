// One tab's board: the committed model and what this tab alone holds around it (previews, selection, tool,
// view, notices), the op queue, the undo history and the event stream. Widgets read its runes; tools call it.

import { appliedOps, batched, sentOps } from "../domain/batch";
import { copyOf, holdsImage, pasted } from "../domain/clipboard";
import type { Clipping } from "../domain/clipboard";
import { GRID_PERIOD } from "../domain/geometry";
import type { Objects } from "../domain/geometry";
import { createHistory } from "../domain/history";
import type { History, Outcome } from "../domain/history";
import { applyOpEvent, applyPresence, applySnapshot, changedProps, createModel, createPreview, ownName, previewedObjects } from "../domain/model";
import type { BoxKind, Model, Preview, Style } from "../domain/model";
import { presenceNoticeOf } from "../domain/presence-notices";
import { skullNoticesOf } from "../domain/skull-notices";
import type { PlayfulNotice } from "../domain/skull-notices";
import { createSkullSound } from "../domain/skull-sound";
import type { SkullSound } from "../domain/skull-sound";
import { createOpQueue, keepEventStream, newId, postName } from "../domain/sync";
import type { OpQueue, StreamKeeper } from "../domain/sync";
import { createView, viewScale } from "../domain/view";
import type { View } from "../domain/view";
import type { BoardObject, ChamberMeta, ObjectOpDraft, ObjectPatch, OpEvent, Peer, Point, Props, SubmittedOp } from "../domain/wire";
import { updateOf } from "../domain/wire";
import { changesOf, createHighlights, moveOffset } from "../render/highlight";
import type { Highlights } from "../render/highlight";
import { layout } from "../render/layout";
import type { Measure, RenderItem } from "../render/layout";
import type { LabelText } from "../render/paint";
import { POINT_DOT_RADIUS } from "../render/style";
import { reorderedZ } from "./reorder";
import { INVALID_DISPLAY_NAME, isLostSoul, isValidDisplayName, nameRefusalMessage, rememberName, rememberedName } from "./naming";

export type Tool = "pan" | "select" | "room" | "poi" | "note" | "line";

export const TOOLS: readonly Tool[] = ["pan", "select", "room", "poi", "note", "line"];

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

export interface NamePrompt {
  open: boolean;
  name: string;
  refusal: string;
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

// The note whose text field has the focus, its text when the edit began, and where the caret starts.
export interface NoteEdit {
  id: string;
  original: string;
  caret?: number;
}

const NOTICE_MS = 6000;
const SESSION_REFUSAL = "invalid_session";
const DISCARDED_STEP_MESSAGE = "Cannot undo.";
// The gap between the size readout and the object it measures, in CSS pixels at every zoom.
const SIZE_READOUT_GAP = 16;

const REFUSAL_MESSAGES: Record<string, string> = {
  [SESSION_REFUSAL]: "Your session has ended; rejoin to keep editing.",
  object_quota_exceeded: "The board holds as many objects as it may.",
  image_quota_exceeded: "The chamber holds as many images as it may.",
  image_from_another_chamber: "That image belongs to another chamber and cannot be pasted here.",
  image_too_large: "That image is too large.",
  payload_too_large: "That change is too large.",
};

function isOnly(ids: readonly string[], id: string): boolean {
  return ids.length === 1 && ids[0] === id;
}

export class BoardStore {
  readonly chamberPath: string;
  readonly model: Model = createModel();
  readonly ops: OpQueue;
  readonly history: History;

  tool = $state<Tool>("select");
  snapping = $state(true);
  #selection = $state.raw<string[]>([]);
  notices = $state.raw<Notice[]>([]);
  presenceNotices = $state.raw<PlayfulNotice[]>([]);
  connection = $state<Connection>("connecting");
  drawing = $state.raw<Drawing | null>(null);
  marquee = $state.raw<Marquee | null>(null);
  // The stroke being drawn with the line tool, as drawn ([UI-16]).
  stroke = $state.raw<Point[] | null>(null);
  view = $state.raw<View>(createView());
  meta = $state.raw<ChamberMeta>(this.model.meta);
  peers = $state.raw<Peer[]>([]);
  shown = $state.raw<Objects>(new Map());
  renderList = $state.raw<RenderItem[]>([]);
  rejoinOpen = $state(false);
  namePrompt = $state.raw<NamePrompt>({ open: false, name: "", refusal: "" });
  noteEdit = $state.raw<NoteEdit | null>(null);
  noteText = $state("");
  // The note whose text field is to take the focus once its page shows ([UI-24b], [UI-42c]).
  noteFocus = $state<string | null>(null);
  noteCaret = $state<number | null>(null);
  toolStyles = $state.raw<Partial<Record<Tool, Style>>>({});

  canvas: HTMLCanvasElement | null = null;
  shiftHeld = false;
  gesture: Gesture | null = null;
  previews: Preview[] = [];
  readonly highlights: Highlights = createHighlights();

  private readonly measure: Measure;
  private readonly sound: SkullSound = createSkullSound((name) => new Audio(`${import.meta.env.BASE_URL}${name}`));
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
    this.renderList = layout(this.shown, this.measure, viewScale(this.view));

    if (this.selection.some((id) => !this.shown.has(id))) {
      this.selection = this.selection.filter((id) => this.shown.has(id));
    }

    if (this.noteEdit && !this.shown.has(this.noteEdit.id)) {
      this.noteEdit = null;
    }
  }

  get selection(): string[] {
    return this.#selection;
  }

  // An edit ends when the selection is no longer its note alone ([UI-4b]), and a focus asked for another note lapses.
  set selection(ids: string[]) {
    this.#selection = ids;

    if (this.noteEdit && !isOnly(ids, this.noteEdit.id)) {
      this.finishNote();
    }

    if (this.noteFocus !== null && ids.length > 0 && !isOnly(ids, this.noteFocus)) {
      this.noteFocus = null;
      this.noteCaret = null;
    }
  }

  toolStyle(): Style {
    return this.toolStyles[this.tool] ?? {};
  }

  setToolStyle(tool: Tool, change: Style): void {
    this.toolStyles = { ...this.toolStyles, [tool]: { ...this.toolStyles[tool], ...change } };
  }

  // Marks what a live op changed, every op of a batch included. Another member's new objects fade in and moved ones
  // slide over from where they were; this tab's own ops, already previewed in place, only get a faint halo.
  private highlightChanges(event: OpEvent, before: ReadonlyMap<string, BoardObject>): void {
    const { changed, removed } = changesOf(event, before.keys(), this.model.objects);
    const own = event.client_id === this.model.clientId;
    const strength = own ? "own" : "full";
    const now = performance.now();
    const applied = appliedOps(event);

    const gone = new Set(removed);
    for (const item of this.renderList.filter((entry) => gone.has(entry.id))) {
      this.highlights.ghost(item, strength, now);
    }

    const added = new Set(applied.flatMap(({ op }) => (op.type === "add" ? [op.object.id] : [])));

    if (!own) {
      for (const { op } of applied) {
        const offset = op.type === "update" ? moveOffset(op.id, op.patch, before, this.model.objects) : undefined;
        const origin = op.type === "update" ? this.entryOf(op.id) : undefined;
        if (offset && origin) {
          this.highlights.ghost(origin, strength, now);
          this.highlights.slide(origin.id, offset, now);
        }
      }
    }

    for (const id of changed) {
      if (!own && added.has(id)) {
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
    this.finishNote();
    this.noteFocus = null;
    this.noteCaret = null;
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
    const opId = this.submitAction(issued);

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

  // The ops of one user action, sent as one op and recorded as one undo step ([SYNC-12], [UNDO-3]); null when
  // there are none.
  submitAction(ops: readonly ObjectOpDraft[]): string | null {
    const op = batched(ops);
    if (op === null) {
      return null;
    }

    const opId = this.ops.submit(op);
    this.history.action(opId);

    return opId;
  }

  submitMeta(patch: Partial<ChamberMeta>): void {
    this.ops.submit({ type: "meta", patch });
  }

  private expectSelectionOnEcho(ops: readonly ObjectOpDraft[]): void {
    for (const op of ops) {
      if (op.type === "add") {
        this.selectOnEcho.add(op.object.id);
      }
    }
  }

  // Sends the ops of one action and shows their effect until they are echoed or refused, as a gesture's preview does.
  submitPreviewed(ops: readonly ObjectOpDraft[], preview: Preview): void {
    const opId = this.submitAction(ops);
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
    const selected = this.selectedObjects();
    const reordered = reorderedZ(selected, [...this.shown.values()], toFront);

    this.submitPatches(reordered.map(({ id, z }) => ({ object: selected.find((object) => object.id === id)!, patch: { z } })));
  }

  // Deletes the selection with one `delete` per object, in one action ([UI-7b], [SYNC-12]).
  deleteSelection(): void {
    const ids = this.selection.filter((selected) => !this.pendingDeletes.has(selected));

    for (const id of ids) {
      this.pendingDeletes.add(id);
    }

    this.submitAction(ids.map((id) => ({ type: "delete", id })));
  }

  // The selected objects as a copy; with nothing selected there is none and the clipboard stays ([UI-34], [UI-34c]).
  copySelection(): Clipping | null {
    return copyOf(this.selection, this.shown);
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
      this.refused("image_from_another_chamber");
      return;
    }

    const paste = pasted(clipping, at, this.shown, this.gestureGrid(), newId);
    for (const id of paste.selection) {
      this.selectOnEcho.add(id);
    }

    this.submitAction(paste.objects.map((object) => ({ type: "add", object })));
  }

  undo(): void {
    this.history.undo();
  }

  redo(): void {
    this.history.redo();
  }

  // The note's text field took the focus: its edit begins from the note's current text ([UI-42b]).
  openNote(id: string): void {
    const object = this.shown.get(id);
    if (!object || object.kind !== "note" || this.noteEdit?.id === id) {
      return;
    }

    this.finishNote();

    const text = String(object.props?.text ?? "");
    this.noteText = text;
    this.noteEdit = { id, original: text, caret: this.noteCaret ?? undefined };
    this.noteCaret = null;
  }

  // Opens note `id`'s page, asking its text field for the focus with the caret at `caret` when one is given
  // ([UI-24b], [UI-42c], [UI-46h]).
  focusNoteText(id: string, caret?: number): void {
    const object = this.shown.get(id);
    if (!object || object.kind !== "note") {
      return;
    }

    this.noteCaret = caret ?? null;

    if (this.noteEdit?.id === id) {
      this.noteEdit = { ...this.noteEdit, caret: this.noteCaret ?? undefined };
      this.noteCaret = null;
    } else {
      this.openNote(id);
    }

    this.noteFocus = id;
  }

  // Ends the note edit; one that changed the text is committed with the field's text, which wins over other members'
  // changes made meanwhile ([UI-4b], [UI-4d], [UI-42e]); one whose note is gone is dropped ([UI-42g]).
  finishNote(): void {
    const edit = this.noteEdit;
    if (!edit) {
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

  // Playful notices last as long as any other notice: presence changes and the shared skull alike ([PRES-8], [SKULL-10]).
  announce(notice: PlayfulNotice): void {
    this.presenceNotices = [...this.presenceNotices, notice];

    setTimeout(() => {
      this.presenceNotices = this.presenceNotices.filter((shown) => shown !== notice);
    }, NOTICE_MS);
  }

  private opSettled(op: SubmittedOp, outcome: Required<Outcome>): void {
    this.history.settled(op, outcome);

    if (outcome.refusal !== null) {
      this.refused(outcome.refusal);
    } else if (outcome.unsent) {
      this.connectionLost();
    }

    for (const sent of sentOps(op)) {
      if (sent.type === "delete") {
        this.pendingDeletes.delete(sent.id);
      } else if (sent.type === "add") {
        this.selectOnEcho.delete(sent.object.id);
      }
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
          const notice = presenceNoticeOf(this.model.peers, this.model.clientId, presence);
          if (notice) {
            this.announce(notice);
          }

          applyPresence(this.model, presence);
          this.peers = this.model.peers;
        },

        op: (event) => {
          for (const notice of skullNoticesOf(this.model.peers, event)) {
            this.announce(notice);
            this.sound.play();
          }

          this.history.observe(event, this.model.objects);
          const before = new Map(this.model.objects);
          applyOpEvent(this.model, event);
          this.highlightChanges(event, before);
          if (event.op.type === "clear") {
            this.history.clear();
          }

          const echoed = appliedOps(event).flatMap(({ op }) => (op.type === "add" && this.selectOnEcho.delete(op.object.id) ? [op.object.id] : []));
          if (echoed.length > 0) {
            this.selection = echoed;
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
