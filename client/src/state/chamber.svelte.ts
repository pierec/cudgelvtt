// The chamber as one seat holds it: its copy of the committed state, kept by `Sync`, the board it shows, its edits, and
// what this seat alone holds around them (selection, interaction, notices). It builds the pieces and wires them by the
// rules in `wiring/`; the browser comes in through its ports. Widgets read the pieces' runes. A discarded chamber is
// disposed, which leaves nothing of it running or reacting.

import type { PlayfulNotice } from "../domain/skull-notices";
import { createSkullSound } from "../domain/skull-sound";
import type { SkullSound } from "../domain/skull-sound";
import type { UnconfirmedMarks } from "../domain/unconfirmed";
import type { MarkerLook } from "../render/layout";
import { Beckons } from "./beckons.svelte";
import { Board } from "./board.svelte";
import { Dismissals } from "./dismissals.svelte";
import { Edits } from "./edits";
import { HeldNotes } from "./held-notes";
import { ImageAdds } from "./image-adds.svelte";
import { Interaction } from "./interaction.svelte";
import { Naming } from "./naming.svelte";
import { NoteEditor } from "./note-editor.svelte";
import { NoticeArrivals, Notices } from "./notices.svelte";
import type { Notice } from "./notices.svelte";
import type { ChamberPorts, Storage } from "./ports";
import { Selection } from "./selection.svelte";
import type { Unsubscribe } from "./emitter";
import { Sync } from "./sync.svelte";
import { UnconfirmedOps } from "./unconfirmed-ops.svelte";
import { installWiring } from "./wiring";

export class Chamber {
  readonly chamberPath: string;
  readonly sync: Sync;
  readonly board: Board;
  readonly imageAdds: ImageAdds;
  readonly edits: Edits;
  readonly notices: Notices<Notice>;
  readonly playful: Notices<PlayfulNotice>;
  readonly beckons: Beckons;
  readonly naming: Naming;
  readonly selection = new Selection();
  readonly dismissals = new Dismissals();
  readonly notes: NoteEditor;
  readonly heldNotes: HeldNotes;
  readonly interaction: Interaction;
  readonly unconfirmedOps: UnconfirmedOps;
  readonly storage: Storage;

  private readonly ports: ChamberPorts;
  private readonly sound: SkullSound;
  private readonly unwire: Unsubscribe;

  constructor(chamberPath: string, ports: ChamberPorts) {
    this.chamberPath = chamberPath;
    this.ports = ports;
    this.storage = ports.storage;
    this.sync = new Sync(chamberPath, ports.fetch);
    this.board = new Board(this.sync, ports.textMeasure, (id) => this.markerLook(id));
    this.imageAdds = new ImageAdds({
      sync: this.sync,
      board: this.board,
      selection: this.selection,
      imageSize: ports.imageSize,
      timer: ports.timer,
      send: (ops, sending) => this.edits.send(ops, sending),
    });
    this.edits = new Edits({ chamberPath, sync: this.sync, board: this.board, selection: this.selection, images: this.imageAdds, grid: () => this.interaction.grid() });
    this.naming = new Naming({
      rename: (name) => this.sync.rename(name),
      storage: ports.storage,
      refused: (code) => this.sync.refuse(code),
    });
    this.heldNotes = new HeldNotes({ sync: this.sync, board: this.board, edits: this.edits });
    this.notes = new NoteEditor({
      note: (id) => {
        const object = this.board.shown.get(id);

        return object?.kind === "note" ? object : undefined;
      },
      commitText: (id, text) => this.heldNotes.commitText(id, text),
    });
    const arrivals = new NoticeArrivals();
    this.notices = new Notices<Notice>(ports.timer, arrivals);
    this.playful = new Notices<PlayfulNotice>(ports.timer, arrivals);
    this.beckons = new Beckons({ sync: this.sync, board: this.board, playful: this.playful, timer: ports.timer, clock: ports.clock });
    this.interaction = new Interaction({
      sync: this.sync,
      board: this.board,
      selection: this.selection,
      edits: this.edits,
      images: this.imageAdds,
      beckons: this.beckons,
    });
    this.unconfirmedOps = new UnconfirmedOps(this.sync, ports.timer);
    this.sound = createSkullSound(ports.clip);

    this.unwire = installWiring({
      refused: this.sync.refused,
      presence: this.sync.presence,
      opApplied: this.sync.opApplied,
      settled: this.sync.settled,
      snapshot: this.sync.snapshot,
      beckoned: this.sync.beckoned,
      board: this.board,
      interaction: this.interaction,
      selection: this.selection,
      notes: this.notes,
      heldNotes: this.heldNotes,
      naming: this.naming,
      notices: this.notices,
      playful: this.playful,
      beckons: this.beckons,
      sound: this.sound,
    });
  }

  // Closes the event stream, removes the wiring, ends the pieces' own subscriptions, cancels the notices' expiries and
  // silences the skull's clip; once more does nothing. Widgets release what they hold themselves.
  dispose(): void {
    this.sync.close();
    this.unwire();
    this.board.dispose();
    this.imageAdds.dispose();
    this.edits.dispose();
    this.unconfirmedOps.dispose();
    this.notices.dispose();
    this.playful.dispose();
    this.beckons.dispose();
    this.sound.stop();
  }

  // Undo and redo wait while an image add's op is not yet issued, as they wait for an unanswered op ([UNDO-21]).
  undo(): void {
    this.sync.undo(this.imageAdds.unissued);
  }

  redo(): void {
    this.sync.redo(this.imageAdds.unissued);
  }

  // The objects marked for this seat's work the server has not confirmed.
  marks(): UnconfirmedMarks {
    return this.board.marks({
      unconfirmed: this.unconfirmedOps.ops,
      held: this.heldNotes.ids(),
      imageAdds: this.imageAdds.ids,
      reverting: (opId) => this.sync.reverting(opId),
    });
  }

  // Without a valid session the chamber page is the join form, which leads back to the board once joined.
  rejoin(): void {
    this.ports.navigate(this.chamberPath);
  }

  // An image add shown as a drop-point marker pulses unless the browser asks for reduced motion ([UI-99l]).
  private markerLook(id: string): MarkerLook | undefined {
    const placement = this.imageAdds.markerPlacement(id);

    return placement && { placement, pulsing: this.ports.motion() };
  }
}

export function createChamber(chamberPath: string, ports: ChamberPorts): Chamber {
  return new Chamber(chamberPath, ports);
}
