import { beforeEach, describe, expect, it, vi } from "vitest";

import { RECONNECT_DELAYS_MS, RESEND_DELAYS_MS } from "../src/domain/sync";
import type { BoardObject, Snapshot } from "../src/domain/wire";
import { Sync } from "../src/state/sync.svelte";
import { EDITS_PAUSED } from "../src/state/sync.svelte";
import { opEvent, room } from "./domain-fixtures";
import { fakeServer } from "./state-server";
import type { FakeServer } from "./state-server";

const ME = { client_id: "me", name: "Alda" };
const BOB = { client_id: "bob", name: "Bob" };

function snapshotOf(seq: number, ...objects: BoardObject[]): Snapshot {
  return { client_id: "me", meta: { name: "Crypt", skull: false }, seq, objects, peers: [ME] };
}

describe("sync", () => {
  let server: FakeServer;
  let sync: Sync;
  let heard: string[];

  beforeEach(() => {
    server = fakeServer();
    sync = new Sync("/c/crypt", server.fetch);
    heard = [];
    sync.snapshot.on(({ ownName }) => void heard.push(`snapshot ${ownName}`));
    sync.opApplied.on(({ event, own }) => void heard.push(`opApplied ${event.op.op_id}${own ? " own" : ""}`));
    sync.settled.on(({ op, outcome }) => void heard.push(`settled ${op.op_id} ${outcome.refusal ?? ""}`.trim()));
    sync.presence.on(({ presence }) => void heard.push(`presence ${presence.status} ${presence.name}`));
    sync.refused.on(({ code }) => void heard.push(`refused ${code}`));
  });

  const received = (seq: number): Promise<void> => vi.waitFor(() => expect(sync.model.seq).toBe(seq));

  async function synced(...objects: BoardObject[]): Promise<void> {
    sync.connect();
    server.send("snapshot", snapshotOf(1, ...objects));
    await received(1);
  }

  it("takes a snapshot as the chamber, connected", async () => {
    await synced(room("r", 0, 0, 40, 40));

    expect(heard).toEqual(["snapshot Alda"]);
    expect(sync.connection).toBe("connected");
    expect(sync.meta).toEqual({ name: "Crypt", skull: false });
    expect(sync.peers).toEqual([ME]);
    expect([...sync.model.objects.keys()]).toEqual(["r"]);
  });

  it("announces another member's op with the objects before and after it", async () => {
    await synced(room("r", 0, 0, 40, 40));
    const applied: { before: number | undefined; after: number | undefined }[] = [];
    sync.opApplied.on(({ before, after }) => void applied.push({ before: before.get("r")?.x, after: after.get("r")?.x }));

    server.send("op", opEvent(2, { op_id: "o", type: "update", id: "r", kind: "room", patch: { x: 100 } }));
    await received(2);

    expect(heard).toEqual(["snapshot Alda", "opApplied o"]);
    expect(applied).toEqual([{ before: 0, after: 100 }]);
  });

  it("settles this seat's own op once it is announced as applied", async () => {
    await synced();
    const opId = sync.submitAction([{ type: "add", object: room("a", 0, 0, 10, 10) }])!;
    await vi.waitFor(() => expect(server.posted).toHaveLength(1));

    server.send("op", opEvent(2, { ...server.posted[0]!, type: "add", object: room("a", 0, 0, 10, 10) }, [], "me"));
    await received(2);

    expect(heard).toEqual(["snapshot Alda", `opApplied ${opId} own`, `settled ${opId}`]);
    expect(sync.undoDepth()).toBe(1);
  });

  it("keeps the meta current with each applied op", async () => {
    await synced();

    server.send("op", opEvent(2, { op_id: "m", type: "meta", patch: { skull: true } }));
    await received(2);

    expect(sync.meta).toEqual({ name: "Crypt", skull: true });
  });

  it("announces a presence change with the roster before it", async () => {
    await synced();
    const before: string[][] = [];
    sync.presence.on(({ peersBefore, clientId }) => void before.push([...peersBefore.map((peer) => peer.name), clientId]));

    server.send("presence", { status: "join", client_id: "bob", name: "Bob", count: 2 });
    await vi.waitFor(() => expect(sync.peers).toEqual([ME, BOB]));

    expect(heard).toEqual(["snapshot Alda", "presence join Bob"]);
    expect(before).toEqual([["Alda", "me"]]);
  });

  it("announces a refused op before it settles, leaving the session alone", async () => {
    await synced();
    server.answerOps({ status: 409, body: { error: "object_quota_exceeded" } });

    const opId = sync.submitAction([{ type: "add", object: room("a", 0, 0, 10, 10) }]);
    await vi.waitFor(() => expect(heard).toContain(`settled ${opId} object_quota_exceeded`));

    expect(heard.slice(1)).toEqual(["refused object_quota_exceeded", `settled ${opId} object_quota_exceeded`]);
    expect(sync.sessionEnded).toBe(false);
  });

  it("ends the session when an op is refused for it", async () => {
    await synced();
    server.answerOps({ status: 401, body: { error: "invalid_session" } });

    sync.submitMeta({ skull: true });
    await vi.waitFor(() => expect(sync.sessionEnded).toBe(true));

    expect(heard.slice(1, 2)).toEqual(["refused invalid_session"]);
  });

  it("ends the session when the event stream is refused, announcing no refusal", async () => {
    server.refuseStream();

    sync.connect();
    await vi.waitFor(() => expect(sync.sessionEnded).toBe(true));

    expect(heard).toEqual([]);
  });

  it("announces a refusal it is told of, ending the session only for the session's code", () => {
    sync.refuse("image_too_large");
    expect(sync.sessionEnded).toBe(false);

    sync.refuse("invalid_session");
    expect(sync.sessionEnded).toBe(true);

    expect(heard).toEqual(["refused image_too_large", "refused invalid_session"]);
  });

  it("answers a rename with the refusal's code, or null once taken", async () => {
    await expect(sync.rename("Alda")).resolves.toBeNull();

    server.answerName({ status: 401, body: { error: "invalid_session" } });

    await expect(sync.rename("Alda")).resolves.toBe("invalid_session");
  });

  async function placed(): Promise<void> {
    await synced();
    sync.submitAction([{ type: "add", object: room("a", 0, 0, 10, 10) }]);
    await vi.waitFor(() => expect(server.posted).toHaveLength(1));
    server.send("op", opEvent(2, { ...server.posted[0]!, type: "add", object: room("a", 0, 0, 10, 10) }, [], "me"));
    await received(2);
  }

  it("undoes by sending a revert of the step's op, and applies the revert's event", async () => {
    await placed();

    sync.undo();
    await vi.waitFor(() => expect(server.posted).toHaveLength(2));
    expect(server.posted[1]).toEqual({ op_id: expect.any(String), type: "revert", seq: 2 });

    server.send("op", opEvent(3, { ...server.posted[1]!, type: "revert", seq: 2, ops: [{ type: "delete", id: "a" }] }, [], "me"));
    await received(3);

    expect(sync.model.objects.has("a")).toBe(false);
    expect([sync.undoDepth(), sync.redoDepth()]).toEqual([0, 1]);
  });

  it("keeps the undo history across a resync, for the server to judge", async () => {
    await placed();

    server.send("snapshot", snapshotOf(3, room("a", 0, 0, 10, 10)));
    await received(3);
    sync.undo();

    await vi.waitFor(() => expect(server.posted).toHaveLength(2));
    expect(server.posted[1]).toMatchObject({ type: "revert", seq: 2 });
  });

  it("lands an action the resync snapshot settled before its echo, with the seq the server answered", async () => {
    await synced();
    sync.submitAction([{ type: "add", object: room("a", 0, 0, 10, 10) }]);
    await vi.waitFor(() => expect(server.posted).toHaveLength(1));
    await new Promise((resume) => setTimeout(resume, 0));

    server.end();
    await vi.waitFor(() => expect(sync.connection).toBe("resyncing"), { timeout: 2000 });
    server.send("snapshot", snapshotOf(2, room("a", 0, 0, 10, 10)));
    await received(2);

    expect(sync.undoDepth()).toBe(1);
    sync.undo();
    await vi.waitFor(() => expect(server.posted).toHaveLength(2));
    expect(server.posted[1]).toMatchObject({ type: "revert", seq: 2 });
  });

  it("announces the objects a resync snapshot replaced before the action it settled settles", async () => {
    await synced(room("a", 0, 0, 10, 10));
    sync.replaced.on(({ before, after }) => void heard.push(`replaced ${before.get("a")?.x} ${after.get("a")?.x}`));
    const opId = sync.submitAction([{ type: "update", id: "a", kind: "room", patch: { x: 5 } }]);
    await vi.waitFor(() => expect(server.posted).toHaveLength(1));
    await new Promise((resume) => setTimeout(resume, 0));

    server.end();
    await vi.waitFor(() => expect(sync.connection).toBe("resyncing"), { timeout: 2000 });
    server.send("snapshot", snapshotOf(2, room("a", 5, 0, 10, 10)));
    await received(2);

    expect(heard.slice(1)).toEqual(["replaced 0 5", `settled ${opId}`, "snapshot Alda"]);
  });

  it("does nothing on undo or redo while the outbox holds an edit, but undoes behind a meta", async () => {
    await placed();
    server.answerOps({ status: 503, body: {} });
    sync.submitAction([{ type: "update", id: "a", kind: "room", patch: { x: 5 } }]);

    sync.undo();
    sync.redo();

    expect(sync.undoDepth()).toBe(1);
    expect(heard.filter((each) => each.startsWith("refused"))).toEqual([]);

    server.send("op", opEvent(3, { ...server.posted[1]!, type: "update", id: "a", kind: "room", patch: { x: 5 } }, [], "me"));
    await received(3);
    server.answerOps({ status: 503, body: {} });
    sync.submitMeta({ name: "Vault" });
    sync.undo();

    expect(sync.undoDepth()).toBe(1);
    await vi.waitFor(() => expect(server.posted.map((op) => op.type)).toContain("revert"), { timeout: 2000 });
  });

  it("does nothing on undo or redo while an edit is yet to be issued, with no notice", async () => {
    await placed();

    sync.undo(true);
    sync.redo(true);
    await new Promise((resume) => setTimeout(resume, 0));

    expect(server.posted).toHaveLength(1);
    expect(sync.undoDepth()).toBe(1);
    expect(heard.filter((each) => each.startsWith("refused"))).toEqual([]);
  });

  it("announces each op it issues as it is queued, an undo's too, and none once closed", async () => {
    await synced();
    const issued: string[] = [];
    sync.issued.on((op) => void issued.push(`${op.type} ${op.op_id}`));

    const added = sync.submitAction([{ type: "add", object: room("a", 0, 0, 10, 10) }])!;
    expect(issued).toEqual([`add ${added}`]);

    await vi.waitFor(() => expect(server.posted).toHaveLength(1));
    server.send("op", opEvent(2, { ...server.posted[0]!, type: "add", object: room("a", 0, 0, 10, 10) }, [], "me"));
    await received(2);

    sync.undo();
    sync.submitMeta({ name: "Vault" });
    sync.close();
    sync.submitMeta({ name: "Crypt" });

    expect(issued.map((each) => each.split(" ")[0])).toEqual(["add", "revert", "meta"]);
  });

  describe("posts the server never answered", () => {
    const gatewayWithoutCode = { status: 503, body: {} };

    it("keep the event stream open and the undo history after a single one", async () => {
      await synced();
      server.answerOps(gatewayWithoutCode);

      sync.submitAction([{ type: "add", object: room("a", 0, 0, 10, 10) }]);
      await vi.waitFor(() => expect(server.posted).toHaveLength(2));
      server.send("op", opEvent(2, { ...server.posted[1]!, type: "add", object: room("a", 0, 0, 10, 10) }, [], "me"));
      await received(2);

      expect(server.posted[1]!.op_id).toBe(server.posted[0]!.op_id);
      expect(server.streams()).toBe(1);
      expect(sync.undoDepth()).toBe(1);
    });

    it("drop the event stream once on the second in a row, and the reopened stream resends at once", async () => {
      await synced();
      server.answerOps(gatewayWithoutCode, gatewayWithoutCode, gatewayWithoutCode);

      sync.submitAction([{ type: "add", object: room("a", 0, 0, 10, 10) }]);
      await vi.waitFor(() => expect(server.streams()).toBe(2), { timeout: 2000 });
      await vi.waitFor(() => expect(server.posted).toHaveLength(3), { timeout: RESEND_DELAYS_MS[0]! / 2 });
      await vi.waitFor(() => expect(server.posted).toHaveLength(4), { timeout: 2000 });

      expect(server.streams()).toBe(2);
      expect(new Set(server.posted.map((op) => op.op_id)).size).toBe(1);
    });
  });

  describe("edits while the event stream is down", () => {
    const addRoom = (): string | null => sync.submitAction([{ type: "add", object: room("a", 0, 0, 10, 10) }]);

    async function disconnected(): Promise<void> {
      await synced();
      server.end();
      await vi.waitFor(() => expect(sync.connection).toBe("disconnected"));
    }

    it("are refused with the paused notice, sending no op and no upload", async () => {
      await disconnected();

      expect(sync.editsPaused).toBe(true);
      expect(addRoom()).toBeNull();
      expect(sync.submitMeta({ skull: true })).toBe(false);
      sync.undo();
      sync.redo();
      expect(await sync.upload(new Blob())).toEqual({ refusal: EDITS_PAUSED });

      expect(server.posted).toEqual([]);
      expect(heard.filter((each) => each.startsWith("refused"))).toEqual(Array(4).fill(`refused ${EDITS_PAUSED}`));
    });

    it("stay paused while resyncing and resume once the snapshot applies", async () => {
      await disconnected();
      await vi.waitFor(() => expect(sync.connection).toBe("resyncing"), { timeout: 2000 });

      expect(addRoom()).toBeNull();

      server.send("snapshot", snapshotOf(1));
      await vi.waitFor(() => expect(sync.connection).toBe("connected"));

      expect(sync.editsPaused).toBe(false);
      expect(addRoom()).not.toBeNull();
      await vi.waitFor(() => expect(server.posted).toHaveLength(1));
    });

    it("are not paused by an op the server has not answered while the stream is open", async () => {
      await synced();
      server.answerOps({ status: 503, body: {} });

      addRoom();
      await vi.waitFor(() => expect(server.posted).toHaveLength(1));

      expect(sync.editsPaused).toBe(false);
      expect(sync.submitAction([{ type: "add", object: room("b", 0, 0, 10, 10) }])).not.toBeNull();
      await vi.waitFor(() => expect(server.posted.map((op) => (op.type === "batch" ? "" : op.type))).toEqual(["add", "add", "add"]), { timeout: 2000 });
      expect(server.posted[1]!.op_id).toBe(server.posted[0]!.op_id);
    });
  });

  it("takes in and announces nothing once closed, reconnecting never", async () => {
    await synced(room("r", 0, 0, 40, 40));
    server.answerOps({ status: 409, body: { error: "object_quota_exceeded" } });
    sync.submitAction([{ type: "add", object: room("a", 0, 0, 10, 10) }]);
    sync.close();

    server.send("op", opEvent(2, { op_id: "o", type: "update", id: "r", kind: "room", patch: { x: 100 } }));
    server.send("snapshot", snapshotOf(3));
    server.send("presence", { status: "join", client_id: "bob", name: "Bob", count: 2 });
    server.end();
    await vi.waitFor(() => expect(server.posted).toHaveLength(1));
    await new Promise((resume) => setTimeout(resume, RECONNECT_DELAYS_MS[0]! + 50));

    expect(heard).toEqual(["snapshot Alda"]);
    expect(sync.model.seq).toBe(1);
    expect(sync.model.objects.get("r")?.x).toBe(0);
    expect(sync.peers).toEqual([ME]);
    expect(sync.connection).toBe("connected");
    expect(server.streams()).toBe(1);
  });

  it("takes in nothing more of a chunk once a listener closes it", async () => {
    await synced(room("r", 0, 0, 40, 40));
    sync.opApplied.on(() => sync.close());

    server.sendTogether(
      ["op", opEvent(2, { op_id: "o", type: "update", id: "r", kind: "room", patch: { x: 100 } })],
      ["op", opEvent(3, { op_id: "p", type: "update", id: "r", kind: "room", patch: { x: 200 } })],
    );
    await received(2);
    await new Promise((resume) => setTimeout(resume, 0));

    expect(heard).toEqual(["snapshot Alda", "opApplied o"]);
    expect(sync.model.seq).toBe(2);
  });

  it("aborts the event stream when closed", async () => {
    await synced();

    sync.close();

    expect(server.streamOpen()).toBe(false);
  });

  it("posts no op once closed", async () => {
    await synced();
    sync.close();

    sync.submitAction([{ type: "add", object: room("a", 0, 0, 10, 10) }]);
    sync.submitMeta({ name: "Crypt" });
    await new Promise((resume) => setTimeout(resume, 0));

    expect(server.posted).toEqual([]);
  });

  it("opens no stream once closed", () => {
    sync.close();

    sync.connect();

    expect(server.streams()).toBe(0);
  });
});
