import { describe, expect, it } from "vitest";

import type { PlayfulNotice } from "../src/domain/skull-notices";
import type { Peer, Presence } from "../src/domain/wire";
import type { OpApplied, PresenceChanged, Refused, SnapshotApplied } from "../src/state/events";
import { Naming } from "../src/state/naming.svelte";
import { Notices } from "../src/state/notices.svelte";
import type { Notice } from "../src/state/notices.svelte";
import { createSignal } from "../src/state/signal";
import { installWiring } from "../src/state/wiring";
import { opEvent } from "./domain-fixtures";

const ALICE: Peer = { client_id: "alice", name: "Alice" };
const BOB: Peer = { client_id: "bob", name: "Bob" };

function wired() {
  const refused = createSignal<Refused>();
  const presence = createSignal<PresenceChanged>();
  const opApplied = createSignal<OpApplied>();
  const snapshot = createSignal<SnapshotApplied>();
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

  installWiring({ refused, presence, opApplied, snapshot, naming, notices, playful, sound: { playing: false, play: () => void plays++ } });

  return { refused, presence, opApplied, snapshot, naming, notices, playful, plays: () => plays };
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
});
