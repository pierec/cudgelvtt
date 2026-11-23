// The chamber as one seat holds it: its copy of the committed state, kept by `Sync`, the board it shows, its edits, and
// what this seat alone holds around them (selection, interaction, notices). It builds the pieces and wires them by the
// rules in `wiring.ts`; the browser comes in through its ports. Widgets read the pieces' runes.

import type { PlayfulNotice } from "../domain/skull-notices";
import { createSkullSound } from "../domain/skull-sound";
import { Board } from "./board.svelte";
import { Edits } from "./edits";
import { Interaction } from "./interaction.svelte";
import { Naming } from "./naming.svelte";
import { NoteEditor } from "./note-editor.svelte";
import { Notices } from "./notices.svelte";
import type { Notice } from "./notices.svelte";
import type { ChamberPorts, Storage } from "./ports";
import { Selection } from "./selection.svelte";
import { Sync } from "./sync.svelte";
import { installWiring } from "./wiring";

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
  readonly interaction: Interaction;
  readonly storage: Storage;

  private readonly ports: ChamberPorts;

  constructor(chamberPath: string, ports: ChamberPorts) {
    this.chamberPath = chamberPath;
    this.ports = ports;
    this.storage = ports.storage;
    this.sync = new Sync(chamberPath, ports.fetch);
    this.board = new Board(this.sync, ports.measure);
    this.edits = new Edits({ chamberPath, sync: this.sync, board: this.board, selection: this.selection, grid: () => this.interaction.grid() });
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
    this.interaction = new Interaction({
      chamberPath,
      sync: this.sync,
      board: this.board,
      selection: this.selection,
      edits: this.edits,
      requestNote: (id, caret) => this.notes.request(id, caret),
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
      interaction: this.interaction,
      selection: this.selection,
      notes: this.notes,
      naming: this.naming,
      notices: this.notices,
      playful: this.playful,
      sound: createSkullSound(ports.clip),
    });
  }

  // Without a valid session the chamber page is the join form, which leads back to the board once joined.
  rejoin(): void {
    this.ports.navigate(this.chamberPath);
  }
}

export function createChamber(chamberPath: string, ports: ChamberPorts): Chamber {
  return new Chamber(chamberPath, ports);
}
