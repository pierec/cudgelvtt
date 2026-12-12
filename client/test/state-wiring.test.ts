import { describe, expect, it, vi } from "vitest";

import { createModel, createPreview } from "../src/domain/model";
import type { PlayfulNotice } from "../src/domain/skull-notices";
import { RECONNECT_DELAYS_MS } from "../src/domain/sync";
import type { BeckonEvent, Peer, Presence } from "../src/domain/wire";
import { createChamber } from "../src/state/chamber.svelte";
import { Beckons } from "../src/state/beckons.svelte";
import type { BoardChanged, OpShown } from "../src/state/board.svelte";
import type { NoteRequested, ToolChanged } from "../src/state/interaction.svelte";
import { Naming } from "../src/state/naming.svelte";
import { NoteEditor } from "../src/state/note-editor.svelte";
import { Notices } from "../src/state/notices.svelte";
import type { Notice } from "../src/state/notices.svelte";
import { Selection } from "../src/state/selection.svelte";
import { createEmitter } from "../src/state/emitter";
import type { OpApplied, PresenceChanged, Refused, Settled, SnapshotApplied } from "../src/state/sync.svelte";
import { installWiring } from "../src/state/wiring";
import type { PointerAt } from "../src/tools/context";
import { note, objectsOf, opEvent, room } from "./domain-fixtures";
import { fakeServer } from "./state-server";

const ALICE: Peer = { client_id: "alice", name: "Alice" };
const BOB: Peer = { client_id: "bob", name: "Bob" };

function wired() {
  const refused = createEmitter<Refused>();
  const presence = createEmitter<PresenceChanged>();
  const opApplied = createEmitter<OpApplied>();
  const beckoned = createEmitter<BeckonEvent>();
  const snapshot = createEmitter<SnapshotApplied>();
  const settled = createEmitter<Settled>();
  const opShown = createEmitter<OpShown>();
  const boardChanged = createEmitter<BoardChanged>();
  const settledOps: string[] = [];
  const toolChanged = createEmitter<ToolChanged>();
  const pressed = createEmitter<void>();
  const noteRequested = createEmitter<NoteRequested>();
  const selection = new Selection();
  const commits: [string, string][] = [];
  const shown = objectsOf(note("n", 0, 0), note("m", 0, 0));
  const notes = new NoteEditor({
    note: (id) => {
      const object = shown.get(id);

      return object?.kind === "note" ? object : undefined;
    },
    commitText: (id, text) => void commits.push([id, text]),
  });
  const renamed: string[] = [];
  const naming = new Naming({
    rename: (name) => {
      renamed.push(name);

      return Promise.resolve(null);
    },
    storage: { get: () => null, set: () => true },
    refused: () => {},
  });
  const notices = new Notices<Notice>(() => () => {});
  const playful = new Notices<PlayfulNotice>(() => () => {});
  const beckons = new Beckons({
    sync: { model: createModel(), beckon: async () => true },
    board: { shown, changeView: () => {} },
    playful,
    timer: () => () => {},
    clock: () => 0,
  });
  let plays = 0;
  let releases = 0;

  const unwire = installWiring({
    refused,
    presence,
    opApplied,
    settled,
    snapshot,
    beckoned,
    board: { changed: boardChanged, opShown, settle: (opId) => void settledOps.push(opId), shown },
    interaction: { toolChanged, pressed, noteRequested },
    selection,
    notes,
    heldNotes: { release: () => void releases++ },
    naming,
    notices,
    playful,
    beckons,
    sound: { playing: false, play: () => void plays++, stop: () => {} },
  });

  return { refused, presence, beckoned, beckons, opApplied, settled, snapshot, opShown, boardChanged, toolChanged, pressed, noteRequested, selection, notes, commits, naming, notices, playful, settledOps, plays: () => plays, releases: () => releases, unwire };
}

function ownAdd(id: string): OpShown {
  const object = room(id, 0, 0, 10, 10);
  const event = opEvent(2, { op_id: `add-${id}`, type: "add", object }, [], "alice");

  return { event, before: new Map(), after: objectsOf(object), renderListBefore: [], own: true };
}

function joined(peer: Peer): Presence {
  return { status: "join", client_id: peer.client_id, name: peer.name, count: 2 };
}

function skullToggle(clientId: string): OpApplied {
  const event = opEvent(3, { op_id: "skull", type: "meta", patch: { skull: true } }, [], clientId);

  return { event, before: new Map(), after: new Map(), own: false, peers: [ALICE, BOB] };
}

function seat() {
  const server = fakeServer();
  // The runs of the timers still to come.
  const timers = new Set<() => void>();
  // The clips started, and whether each is still playing.
  const clips: { playing: boolean }[] = [];
  const chamber = createChamber("/c/crypt", {
    textMeasure: (text, size) => text.length * size * 0.5,
    fetch: server.fetch,
    timer: (run) => {
      timers.add(run);

      return () => void timers.delete(run);
    },
    clock: () => 0,
    navigate: () => {},
    imageSize: async () => ({ width: 40, height: 20 }),
    motion: () => true,
    clip: () => {
      const clip = { playing: false };
      clips.push(clip);

      return {
        addEventListener: () => {},
        play: () => Promise.resolve(void (clip.playing = true)),
        pause: () => void (clip.playing = false),
      };
    },
    storage: { get: () => null, set: () => true },
  });

  return { server, chamber, timers, clips };
}

const pointer = (x: number, y: number): PointerAt => ({ world: { x, y }, client: { x, y } });

// A seat editing note `n`, selected alone, its text changed to "new"; the board also shows room `r`.
async function seatEditingNote() {
  const { server, chamber, timers } = seat();
  chamber.sync.connect();
  server.send("snapshot", {
    client_id: "me",
    meta: { name: "Crypt", skull: false },
    seq: 1,
    objects: [note("n", 0, 0), room("r", 300, 300, 40, 40)],
    peers: [ALICE],
  });
  await vi.waitFor(() => expect(chamber.sync.model.seq).toBe(1));
  chamber.selection.select(["n"]);
  chamber.notes.begin("n");
  chamber.notes.text = "new";

  return { server, chamber, timers };
}

const sentText = { type: "update", id: "n", patch: { props: { text: "new" } } };

describe("wiring", () => {
  it("leaves a notice for a refusal, saying what the code means", () => {
    const { refused, notices } = wired();

    refused.emit({ code: "object_quota_exceeded" });

    expect(notices.items).toEqual([{ code: "object_quota_exceeded", message: "The board holds as many objects as it may." }]);
  });

  it("leaves a notice for a change that would grow a full board", () => {
    const { refused, notices } = wired();

    refused.emit({ code: "state_quota_exceeded" });

    expect(notices.items).toEqual([
      { code: "state_quota_exceeded", message: "The board holds as much as it may; trim some text or clear something away first." },
    ]);
  });

  it("leaves a generic notice for a refusal it has no words for", () => {
    const { refused, notices } = wired();

    refused.emit({ code: "odd" });

    expect(notices.items).toEqual([{ code: "odd", message: "The change was refused: odd." }]);
  });

  it("leaves a notice for an undo the server can no longer make", () => {
    const { refused, notices } = wired();

    refused.emit({ code: "revert_superseded" });
    refused.emit({ code: "revert_expired" });

    expect(notices.items).toEqual([
      { code: "revert_superseded", message: "Cannot undo." },
      { code: "revert_expired", message: "That is too old to undo." },
    ]);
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

  it("lights another member's beckon and leaves a notice naming its target from this board", () => {
    const { beckoned, beckons, playful } = wired();
    const target = { id: "n", x: 0, y: 0, w: 100, h: 60 };

    beckoned.emit({ client_id: "bob", name: "Bob", target });

    expect(playful.items).toEqual([{ status: "beckon", name: "Bob", text: "Bob beckons to the note", own: false, target }]);
    expect(beckons.lights).toEqual([{ name: "Bob", target, own: false, since: 0 }]);
  });

  it("lights a beckoned object this board lacks as a spot at its centre", () => {
    const { beckoned, beckons, playful } = wired();

    beckoned.emit({ client_id: "bob", name: "Bob", target: { id: "ghost", x: 100, y: 100, w: 40, h: 20 } });

    expect(playful.items[0]).toMatchObject({ text: "Bob beckons to a spot" });
    expect(beckons.lights[0]?.target).toEqual({ x: 120, y: 110, w: 0, h: 0 });
  });

  it("keeps beckon notices in arrival order among presence notices", () => {
    const { beckoned, presence, playful } = wired();

    presence.emit({ presence: joined(BOB), peersBefore: [ALICE], clientId: "alice" });
    beckoned.emit({ client_id: "bob", name: "Bob", target: { x: 1, y: 2, w: 0, h: 0 } });

    expect(playful.items.map((notice) => ("status" in notice ? notice.status : null))).toEqual(["join", "beckon"]);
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

  it("releases the note text held while edits were paused once a snapshot applies", () => {
    const { snapshot, releases } = wired();

    snapshot.emit({ ownName: "Alice" });

    expect(releases()).toBe(1);
  });

  it("opens the note a tool requests, asking its text field for the focus", () => {
    const { noteRequested, notes } = wired();

    noteRequested.emit({ id: "n", caret: 2 });

    expect(notes.edit).toMatchObject({ id: "n", caret: 2 });
    expect(notes.pending).toBe("n");
  });

  it("ends the note edit when the selection is no longer the note alone", () => {
    const { selection, notes, commits } = wired();
    notes.begin("n");
    notes.text = "new";

    selection.select(["n", "m"]);

    expect(notes.edit).toBeNull();
    expect(commits).toEqual([["n", "new"]]);
  });

  it("keeps the note edit while the note alone is selected", () => {
    const { selection, notes, commits } = wired();
    notes.begin("n");

    selection.select(["n"]);

    expect(notes.edit?.id).toBe("n");
    expect(commits).toEqual([]);
  });

  it("drops a focus request for a note that is not the selection alone", () => {
    const { selection, notes } = wired();
    notes.request("n");

    selection.select(["m"]);

    expect(notes.pending).toBeNull();
  });

  it("keeps only what the board shows selected", () => {
    const { boardChanged, selection } = wired();
    selection.select(["a", "b"]);

    boardChanged.emit({ shown: objectsOf(room("b", 0, 0, 10, 10)) });

    expect(selection.ids).toEqual(["b"]);
  });

  it("ends the edit of a note the board no longer shows, sending nothing", () => {
    const { boardChanged, notes, commits } = wired();
    notes.begin("n");
    notes.text = "new";

    boardChanged.emit({ shown: objectsOf(note("m", 0, 0)) });

    expect(notes.edit).toBeNull();
    expect(commits).toEqual([]);
  });

  it("ends the note edit and drops the focus request when the tool changes", () => {
    const { toolChanged, notes, commits } = wired();
    notes.request("n");
    notes.text = "new";

    toolChanged.emit({ tool: "room" });

    expect(notes.edit).toBeNull();
    expect(notes.pending).toBeNull();
    expect(commits).toEqual([["n", "new"]]);
  });

  it("ends the note edit when the board is pressed", () => {
    const { pressed, notes, commits } = wired();
    notes.begin("n");
    notes.text = "new";

    pressed.emit();

    expect(notes.edit).toBeNull();
    expect(commits).toEqual([["n", "new"]]);
  });

  it("leaves the selection alone when this seat's add is echoed", () => {
    const { opShown, settled, selection } = wired();
    selection.select(["old"]);
    selection.placed(["a"]);
    const applied = ownAdd("a");

    opShown.emit(applied);
    settled.emit({ op: applied.event.op, outcome: { refusal: null, unsent: false, ignored: false, seq: null } });

    expect(selection.ids).toEqual(["a"]);
  });

  it("restores the earlier selection when an add's op is refused", () => {
    const { opShown, settled, selection } = wired();
    selection.select(["old"]);
    selection.placed(["a"]);
    const applied = ownAdd("a");

    settled.emit({ op: applied.event.op, outcome: { refusal: "object_quota_exceeded", unsent: false, ignored: false, seq: null } });
    opShown.emit(applied);

    expect(selection.ids).toEqual(["old"]);
  });

  it("settles the op on the board once it is echoed or refused", () => {
    const { settled, settledOps } = wired();
    const { event } = ownAdd("a");

    settled.emit({ op: event.op, outcome: { refusal: "object_quota_exceeded", unsent: false, ignored: false, seq: null } });

    expect(settledOps).toEqual(["add-a"]);
  });

  it("restores the earlier selection when the board drops an add from another member's delete", () => {
    const { boardChanged, selection } = wired();
    selection.select(["old"]);
    selection.placed(["a"]);

    boardChanged.emit({ shown: objectsOf(room("old", 0, 0, 10, 10)) });

    expect(selection.ids).toEqual(["old"]);
  });

  it("shows an add whose placement ended a note edit with the layout from before the op", async () => {
    const { server, chamber } = seat();
    const renderListsBefore: unknown[] = [];
    chamber.board.opShown.on(({ renderListBefore }) => void renderListsBefore.push(renderListBefore));
    chamber.sync.connect();
    server.send("snapshot", { client_id: "me", meta: { name: "Crypt", skull: false }, seq: 1, objects: [note("n", 0, 0)], peers: [ALICE] });
    await vi.waitFor(() => expect(chamber.sync.model.seq).toBe(1));
    chamber.selection.select(["n"]);
    chamber.notes.begin("n");
    chamber.notes.text = "a longer text";
    const preview = createPreview();
    preview.adds.set("a", room("a", 200, 0, 10, 10));
    chamber.board.addPreview(preview, "add-a");
    chamber.selection.placed(["a"]);
    const laidOutBefore = chamber.board.renderList;

    server.send("op", opEvent(2, { op_id: "add-a", type: "add", object: room("a", 200, 0, 10, 10) }, [], "me"));
    await vi.waitFor(() => expect(chamber.sync.model.seq).toBe(2));

    expect(chamber.selection.ids).toEqual(["a"]);
    expect(chamber.notes.edit).toBeNull();
    await vi.waitFor(() => expect(server.posted).toMatchObject([{ type: "update", id: "n", patch: { props: { text: "a longer text" } } }]));
    expect(renderListsBefore).toEqual([laidOutBefore]);
    expect(renderListsBefore[0]).toBe(laidOutBefore);
  });

  it("sends nothing for the edit of a selected note the board no longer shows", async () => {
    const { server, chamber } = seat();
    chamber.sync.connect();
    server.send("snapshot", { client_id: "me", meta: { name: "Crypt", skull: false }, seq: 1, objects: [note("n", 0, 0)], peers: [ALICE] });
    await vi.waitFor(() => expect(chamber.sync.model.seq).toBe(1));
    chamber.selection.select(["n"]);
    chamber.notes.begin("n");
    chamber.notes.text = "new";

    server.send("op", opEvent(2, { op_id: "x", type: "delete", id: "n" }, [], "alice"));
    await vi.waitFor(() => expect(chamber.sync.model.seq).toBe(2));

    expect(chamber.selection.ids).toEqual([]);
    expect(chamber.notes.edit).toBeNull();
    expect(server.posted).toEqual([]);
  });

  it("sends the note's text when another object is selected, keeping that selection", async () => {
    const { server, chamber } = await seatEditingNote();

    chamber.selection.select(["r"]);

    expect(chamber.notes.edit).toBeNull();
    expect(chamber.selection.ids).toEqual(["r"]);
    expect(chamber.board.shown.get("n")).toMatchObject({ props: { text: "new" } });
    await vi.waitFor(() => expect(server.posted).toMatchObject([sentText]));
  });

  it("sends the note's text before the tool changes", async () => {
    const { server, chamber } = await seatEditingNote();

    chamber.interaction.selectTool("room");

    expect(chamber.notes.edit).toBeNull();
    expect(chamber.interaction.tool).toBe("room");
    await vi.waitFor(() => expect(server.posted).toMatchObject([sentText]));
  });

  it("sends the note's text when the note itself is pressed, keeping it selected", async () => {
    const { server, chamber } = await seatEditingNote();
    const onNote = pointer(4, 4);

    chamber.interaction.press(onNote, 0, { shift: false, space: false });
    chamber.interaction.release(onNote, { shift: false, space: false });

    expect(chamber.notes.edit).toBeNull();
    expect(chamber.selection.ids).toEqual(["n"]);
    await vi.waitFor(() => expect(server.posted).toMatchObject([sentText]));
  });

  it("opens the page of a note the note tool places", async () => {
    const { server, chamber } = await seatEditingNote();
    chamber.interaction.selectTool("note");

    chamber.interaction.click(pointer(600, 600), { shift: false, space: false });

    await vi.waitFor(() => expect(server.posted).toHaveLength(2));
    const placed = server.posted[1]!;
    const id = placed.type === "add" ? placed.object.id : "";
    expect(chamber.notes.edit?.id).toBe(id);
    expect(chamber.notes.pending).toBe(id);
  });
});

describe("disposing", () => {
  it("leaves no rule acting once the wiring is removed", () => {
    const wiring = wired();
    wiring.selection.select(["n"]);
    wiring.notes.begin("n");
    wiring.notes.text = "new";

    wiring.unwire();
    wiring.refused.emit({ code: "odd" });
    wiring.presence.emit({ presence: joined(BOB), peersBefore: [ALICE], clientId: "alice" });
    wiring.opApplied.emit(skullToggle("bob"));
    wiring.snapshot.emit({ ownName: "Lost soul #A1B2" });
    wiring.noteRequested.emit({ id: "m" });
    wiring.boardChanged.emit({ shown: objectsOf(room("b", 0, 0, 10, 10)) });
    wiring.toolChanged.emit({ tool: "room" });
    wiring.pressed.emit();
    const applied = ownAdd("a");
    wiring.selection.placed(["a"]);
    wiring.opShown.emit(applied);
    wiring.settled.emit({ op: applied.event.op, outcome: { refusal: "object_quota_exceeded", unsent: false, ignored: false, seq: null } });

    expect(wiring.notices.items).toEqual([]);
    expect(wiring.playful.items).toEqual([]);
    expect(wiring.plays()).toBe(0);
    expect(wiring.naming.prompt.open).toBe(false);
    expect(wiring.selection.ids).toEqual(["a"]);
    expect(wiring.notes.edit).toMatchObject({ id: "n" });
    expect(wiring.notes.pending).toBeNull();
    expect(wiring.commits).toEqual([]);
    expect(wiring.settledOps).toEqual([]);
  });

  it("restores no selection once the wiring is removed", () => {
    const { settled, selection, unwire } = wired();
    const applied = ownAdd("a");
    selection.select(["old"]);
    selection.placed(["a"]);

    unwire();
    settled.emit({ op: applied.event.op, outcome: { refusal: "object_quota_exceeded", unsent: false, ignored: false, seq: null } });

    expect(selection.ids).toEqual(["a"]);
  });

  it("leaves a disposed chamber deaf to the server, reconnecting never", async () => {
    const { server, chamber, timers } = await seatEditingNote();
    chamber.sync.refuse("object_quota_exceeded");
    const shown = chamber.board.shown;
    const notices = chamber.notices.items;

    chamber.dispose();
    server.send("op", opEvent(2, { op_id: "x", type: "delete", id: "n" }, [], "alice"));
    server.send("op", opEvent(3, { op_id: "skull", type: "meta", patch: { skull: true } }, [], "alice"));
    server.send("presence", joined(BOB));
    server.send("snapshot", { client_id: "me", meta: { name: "Crypt", skull: false }, seq: 4, objects: [], peers: [ALICE] });
    server.end();
    await new Promise((resume) => setTimeout(resume, RECONNECT_DELAYS_MS[0]! + 50));

    expect(chamber.sync.model.seq).toBe(1);
    expect(chamber.board.shown).toBe(shown);
    expect(chamber.selection.ids).toEqual(["n"]);
    expect(chamber.notes.edit).toMatchObject({ id: "n" });
    expect(chamber.notes.text).toBe("new");
    expect(chamber.notices.items).toBe(notices);
    expect(chamber.playful.items).toEqual([]);
    expect(server.posted).toEqual([]);
    expect(server.streams()).toBe(1);
    expect(timers.size).toBe(0);
  });

  it("leaves a disposed chamber's pieces acting on one another no more", async () => {
    const { chamber } = await seatEditingNote();

    chamber.dispose();
    chamber.interaction.selectTool("room");
    chamber.sync.refuse("object_quota_exceeded");

    expect(chamber.notes.edit).toMatchObject({ id: "n" });
    expect(chamber.notices.items).toEqual([]);
  });

  it("releases the board's and the edits' own subscriptions", () => {
    const { chamber } = seat();
    const board = vi.spyOn(chamber.board, "dispose");
    const edits = vi.spyOn(chamber.edits, "dispose");

    chamber.dispose();

    expect(board).toHaveBeenCalledOnce();
    expect(edits).toHaveBeenCalledOnce();
  });

  it("silences the skull's clip once disposed", async () => {
    const { server, chamber, clips } = seat();
    chamber.sync.connect();
    server.send("snapshot", { client_id: "me", meta: { name: "Crypt", skull: false }, seq: 1, objects: [], peers: [ALICE] });
    server.send("op", opEvent(2, { op_id: "skull", type: "meta", patch: { skull: true } }, [], "alice"));
    await vi.waitFor(() => expect(clips).toEqual([{ playing: true }]));

    chamber.dispose();

    expect(clips).toEqual([{ playing: false }]);
  });

  it("does nothing more when disposed again", async () => {
    const { server, chamber, timers } = await seatEditingNote();
    chamber.sync.refuse("object_quota_exceeded");
    chamber.dispose();

    chamber.dispose();
    server.send("op", opEvent(2, { op_id: "x", type: "delete", id: "n" }, [], "alice"));
    await new Promise((resume) => setTimeout(resume, 0));

    expect(chamber.sync.model.seq).toBe(1);
    expect(server.streams()).toBe(1);
    expect(timers.size).toBe(0);
  });
});
