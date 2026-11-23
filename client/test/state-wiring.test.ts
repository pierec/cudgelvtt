import { describe, expect, it } from "vitest";

import type { PlayfulNotice } from "../src/domain/skull-notices";
import type { Peer, Presence } from "../src/domain/wire";
import type { BoardChanged, OpApplied, PresenceChanged, Refused, Settled, SnapshotApplied } from "../src/state/events";
import { Naming } from "../src/state/naming.svelte";
import { Notices } from "../src/state/notices.svelte";
import type { Notice } from "../src/state/notices.svelte";
import { Selection } from "../src/state/selection.svelte";
import { createSignal } from "../src/state/signal";
import { installWiring } from "../src/state/wiring";
import type { NoteEditing } from "../src/state/wiring";
import { objectsOf, opEvent, room } from "./domain-fixtures";

const ALICE: Peer = { client_id: "alice", name: "Alice" };
const BOB: Peer = { client_id: "bob", name: "Bob" };

function wired() {
  const refused = createSignal<Refused>();
  const presence = createSignal<PresenceChanged>();
  const opApplied = createSignal<OpApplied>();
  const snapshot = createSignal<SnapshotApplied>();
  const settled = createSignal<Settled>();
  const boardChanged = createSignal<BoardChanged>();
  const selection = new Selection();
  const notes = noteEditing();
  const renamed: string[] = [];
  const naming = new Naming({
    rename: (name) => {
      renamed.push(name);

      return Promise.resolve(null);
    },
    storage: { get: () => null, set: () => true },
    refused: () => {},
  });
  const notices = new Notices<Notice>(() => {});
  const playful = new Notices<PlayfulNotice>(() => {});
  let plays = 0;

  installWiring({
    refused,
    presence,
    opApplied,
    settled,
    snapshot,
    boardChanged,
    selection,
    notes,
    naming,
    notices,
    playful,
    sound: { playing: false, play: () => void plays++ },
  });

  return { refused, presence, opApplied, settled, snapshot, boardChanged, selection, notes, naming, notices, playful, plays: () => plays };
}

// A note edit that records what the rules ask of it.
interface FakeNoteEditing extends NoteEditing {
  noteEdit: { id: string } | null;
  noteFocus: string | null;
  calls: string[];
}

function noteEditing(): FakeNoteEditing {
  const calls: string[] = [];
  const notes: FakeNoteEditing = {
    noteEdit: null,
    noteFocus: null,
    calls,
    finishNote: () => {
      calls.push("finish");
      notes.noteEdit = null;
    },
    cancelNoteRequest: () => {
      calls.push("cancel");
      notes.noteFocus = null;
    },
  };

  return notes;
}

function ownAdd(id: string): OpApplied {
  const object = room(id, 0, 0, 10, 10);
  const event = opEvent(2, { op_id: `add-${id}`, type: "add", object }, [], "alice");

  return { event, before: new Map(), after: objectsOf(object), own: true, peers: [ALICE] };
}

function joined(peer: Peer): Presence {
  return { status: "join", client_id: peer.client_id, name: peer.name, count: 2 };
}

function skullToggle(clientId: string): OpApplied {
  const event = opEvent(3, { op_id: "skull", type: "meta", patch: { skull: true } }, [], clientId);

  return { event, before: new Map(), after: new Map(), own: false, peers: [ALICE, BOB] };
}

describe("wiring", () => {
  it("leaves a notice for a refusal, saying what the code means", () => {
    const { refused, notices } = wired();

    refused.emit({ code: "object_quota_exceeded" });

    expect(notices.items).toEqual([{ code: "object_quota_exceeded", message: "The board holds as many objects as it may." }]);
  });

  it("leaves a generic notice for a refusal it has no words for", () => {
    const { refused, notices } = wired();

    refused.emit({ code: "odd" });

    expect(notices.items).toEqual([{ code: "odd", message: "The change was refused: odd." }]);
  });

  it("leaves a notice with its own message and no code for a discarded step", () => {
    const { refused, notices } = wired();

    refused.emit({ code: "", message: "Cannot undo." });

    expect(notices.items).toEqual([{ code: "", message: "Cannot undo." }]);
  });

  it("leaves a playful notice for another member joining", () => {
    const { presence, playful } = wired();

    presence.emit({ presence: joined(BOB), peersBefore: [ALICE], clientId: "alice" });

    expect(playful.items).toHaveLength(1);
    expect(playful.items[0]).toMatchObject({ status: "join", name: "Bob" });
  });

  it("leaves no notice for this member's own join", () => {
    const { presence, playful } = wired();

    presence.emit({ presence: joined(ALICE), peersBefore: [], clientId: "alice" });

    expect(playful.items).toEqual([]);
  });

  it("reads a join against the roster before it applied", () => {
    const { presence, playful } = wired();

    presence.emit({ presence: joined(BOB), peersBefore: [ALICE, BOB], clientId: "alice" });

    expect(playful.items).toEqual([]);
  });

  it("leaves a playful notice and plays the clip for a skull toggle", () => {
    const { opApplied, playful, plays } = wired();

    opApplied.emit(skullToggle("bob"));

    expect(playful.items).toHaveLength(1);
    expect(playful.items[0]).toMatchObject({ name: "Bob" });
    expect(plays()).toBe(1);
  });

  it("leaves nothing for an op that is not a skull toggle", () => {
    const { opApplied, playful, plays } = wired();
    const applied = skullToggle("bob");

    opApplied.emit({ ...applied, event: opEvent(3, { op_id: "x", type: "meta", patch: { name: "Crypt" } }, [], "bob") });

    expect(playful.items).toEqual([]);
    expect(plays()).toBe(0);
  });

  it("prompts for a name when a snapshot leaves a lost soul", () => {
    const { snapshot, naming } = wired();

    snapshot.emit({ ownName: "Lost soul #A1B2" });

    expect(naming.prompt.open).toBe(true);
  });

  it("leaves a named member alone when a snapshot arrives", () => {
    const { snapshot, naming } = wired();

    snapshot.emit({ ownName: "Alice" });

    expect(naming.prompt.open).toBe(false);
  });

  it("ends the note edit when the selection is no longer the note alone", () => {
    const { selection, notes } = wired();
    notes.noteEdit = { id: "n" };

    selection.select(["n", "r"]);

    expect(notes.calls).toEqual(["finish"]);
  });

  it("keeps the note edit while the note alone is selected", () => {
    const { selection, notes } = wired();
    notes.noteEdit = { id: "n" };

    selection.select(["n"]);

    expect(notes.calls).toEqual([]);
  });

  it("ends the note edit when the selection is cleared, keeping the focus request", () => {
    const { selection, notes } = wired();
    selection.select(["n"]);
    notes.noteEdit = { id: "n" };
    notes.noteFocus = "n";

    selection.clear();

    expect(notes.calls).toEqual(["finish"]);
    expect(notes.noteFocus).toBe("n");
  });

  it("drops a focus request for a note that is not the selection alone", () => {
    const { selection, notes } = wired();
    notes.noteFocus = "n";

    selection.select(["r"]);

    expect(notes.calls).toEqual(["cancel"]);
  });

  it("keeps a focus request for the note selected alone", () => {
    const { selection, notes } = wired();
    notes.noteFocus = "n";

    selection.select(["n"]);

    expect(notes.calls).toEqual([]);
  });

  it("keeps only what the board shows selected", () => {
    const { boardChanged, selection } = wired();
    selection.select(["a", "b"]);

    boardChanged.emit({ shown: objectsOf(room("b", 0, 0, 10, 10)) });

    expect(selection.ids).toEqual(["b"]);
  });

  it("ends the edit of a selected note the board no longer shows", () => {
    const { boardChanged, selection, notes } = wired();
    selection.select(["n"]);
    notes.noteEdit = { id: "n" };

    boardChanged.emit({ shown: new Map() });

    expect(notes.calls).toEqual(["finish"]);
  });

  it("selects this seat's own add when it is echoed", () => {
    const { opApplied, settled, selection } = wired();
    selection.select(["old"]);
    selection.expectOnEcho(["a"]);
    const applied = ownAdd("a");

    opApplied.emit(applied);
    settled.emit({ op: applied.event.op, outcome: { refusal: null, unsent: false, ignored: false } });

    expect(selection.ids).toEqual(["a"]);
  });

  it("selects nothing for an add whose op settled without an echo", () => {
    const { opApplied, settled, selection } = wired();
    selection.expectOnEcho(["a"]);
    const applied = ownAdd("a");

    settled.emit({ op: applied.event.op, outcome: { refusal: "object_quota_exceeded", unsent: false, ignored: false } });
    opApplied.emit(applied);

    expect(selection.ids).toEqual([]);
  });
});
