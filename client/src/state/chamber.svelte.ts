// The chamber as one seat holds it: its copy of the committed state, kept by `Sync`, the board it shows, its edits, and
// what this seat alone holds around them (selection, tool, notices). The browser comes in through its ports. Widgets
// read its runes; tools call it.

import { GRID_PERIOD } from "../domain/geometry";
import type { BoxKind, Preview, Style } from "../domain/model";
import type { PlayfulNotice } from "../domain/skull-notices";
import { createSkullSound } from "../domain/skull-sound";
import type { ObjectOpDraft, Point } from "../domain/wire";
import { handlesOf } from "../render/handles";
import type { Handle } from "../render/handles";
import type { LabelText } from "../render/paint";
import { Board } from "./board.svelte";
import { Edits } from "./edits";
import type { ToolChanged } from "./events";
import { Naming } from "./naming.svelte";
import { NoteEditor } from "./note-editor.svelte";
import { Notices } from "./notices.svelte";
import type { Notice } from "./notices.svelte";
import type { ChamberPorts, Storage } from "./ports";
import { Selection } from "./selection.svelte";
import { createSignal } from "./signal";
import { Sync } from "./sync.svelte";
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

// The gap between the size readout and the object it measures, in CSS pixels at every zoom.
const SIZE_READOUT_GAP = 16;

export class Chamber {
  readonly chamberPath: string;
  readonly sync: Sync;
  readonly board: Board;
  readonly edits: Edits;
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
  toolStyles = $state.raw<Partial<Record<Tool, Style>>>({});

  shiftHeld = false;
  gesture: Gesture | null = null;

  private readonly ports: ChamberPorts;
  private readonly toolChanges = createSignal<ToolChanged>();

  constructor(chamberPath: string, ports: ChamberPorts) {
    this.chamberPath = chamberPath;
    this.ports = ports;
    this.storage = ports.storage;
    this.sync = new Sync(chamberPath, ports.fetch);
    this.board = new Board(this.sync, ports.measure);
    this.edits = new Edits({ chamberPath, sync: this.sync, board: this.board, selection: this.selection, grid: () => this.gestureGrid() });
    this.naming = new Naming({
      rename: (name) => this.sync.rename(name),
      storage: ports.storage,
      refused: (code) => this.sync.refuse(code),
    });
    this.notes = new NoteEditor({
      note: (id) => {
        const object = this.board.shown.get(id);

        return object?.kind === "note" ? object : undefined;
      },
      commitText: (id, text) => this.edits.commitProps(id, { text }),
    });
    this.notices = new Notices<Notice>(ports.timer);
    this.playful = new Notices<PlayfulNotice>(ports.timer);

    installWiring({
      refused: this.sync.refused,
      presence: this.sync.presence,
      opApplied: this.sync.opApplied,
      settled: this.sync.settled,
      snapshot: this.sync.snapshot,
      board: this.board,
      toolChanged: this.toolChanges,
      selection: this.selection,
      notes: this.notes,
      naming: this.naming,
      notices: this.notices,
      playful: this.playful,
      sound: createSkullSound(ports.clip),
    });
  }

  toolStyle(): Style {
    return this.toolStyles[this.tool] ?? {};
  }

  setToolStyle(tool: Tool, change: Style): void {
    this.toolStyles = { ...this.toolStyles, [tool]: { ...this.toolStyles[tool], ...change } };
  }

  // The handles of the one selected object, as drawn and as grabbed; none unless exactly one object is selected.
  handles(): Handle[] {
    const ids = this.selection.ids;
    const entry = ids.length === 1 ? this.board.entryOf(ids[0]!) : undefined;

    return entry ? handlesOf(entry, this.board.shown.get(entry.id)) : [];
  }

  // The grid period that what this member creates, moves or resizes now snaps to ([UI-8b]): a square, or 0 while they
  // have snapping off ([UI-8]).
  gestureGrid(): number {
    return this.snapping ? GRID_PERIOD : 0;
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
    const object = id === undefined ? undefined : this.board.shown.get(id);
    const entry = id === undefined ? undefined : this.board.entryOf(id);

    if (!id || !object || !entry || !gesture?.preview || !(gesture.preview.adds.has(id) || gesture.preview.patches.has(id))) {
      return null;
    }

    const bottom = Math.max(...entry.corners.map((corner) => corner.y));

    return { text: `${Math.round(object.w)} × ${Math.round(object.h)}`, x: entry.center.x, y: bottom + SIZE_READOUT_GAP / this.board.scale() };
  }

  beginGesture(gesture: Gesture): void {
    this.gesture = gesture;

    if (gesture.preview) {
      this.board.holdPreview(gesture.preview, gesture.reshow);
    }
  }

  // The gesture's ops go as one action; its preview stays until that op settles, and the board is laid out again.
  endGesture(issued: ObjectOpDraft[]): void {
    const preview = this.gesture?.preview;
    this.gesture = null;
    this.marquee = null;
    this.stroke = null;

    this.edits.submitGesture(issued, preview ?? null);

    if (issued.some((op) => op.type === "add")) {
      this.returnToSelect();
    }

    if (!preview) {
      this.board.refresh();
    }
  }

  abandonGesture(): void {
    if (this.gesture) {
      this.endGesture([]);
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
