import { describe, expect, it } from "vitest";

import { JOIN_MESSAGES, LEAVE_MESSAGES, RENAME_MESSAGES, presenceNoticeOf } from "../src/domain/presence-notices";
import type { Peer, Presence } from "../src/domain/wire";

const ALICE: Peer = { client_id: "alice", name: "Alice" };
const BOB: Peer = { client_id: "bob", name: "Bob" };
const ALMOST_ONE = 1 - Number.EPSILON;

function presence(status: Presence["status"], peer: Peer): Presence {
  return { status, client_id: peer.client_id, name: peer.name, count: 2 };
}

describe("presence notices", () => {
  it("announces another member joining by name", () => {
    expect(presenceNoticeOf([ALICE], "alice", presence("join", BOB), () => 0)).toEqual({ status: "join", name: "Bob", text: JOIN_MESSAGES[0]!("Bob") });
  });

  it("announces another member leaving under the name the roster knows", () => {
    expect(presenceNoticeOf([ALICE, BOB], "alice", presence("leave", { client_id: "bob", name: "" }), () => 0)).toEqual({
      status: "leave",
      name: "Bob",
      text: LEAVE_MESSAGES[0]!("Bob"),
    });
  });

  it("announces another member renaming with the old and the new name", () => {
    const notice = presenceNoticeOf([ALICE, BOB], "alice", presence("rename", { client_id: "bob", name: "Ann" }), () => 0);
    expect(notice).toEqual({ status: "rename", name: "Ann", text: RENAME_MESSAGES[0]!("Bob", "Ann") });
  });

  it("does not announce the member's own events", () => {
    for (const status of ["join", "leave", "rename"] as const) {
      expect(presenceNoticeOf([ALICE], "alice", presence(status, { client_id: "alice", name: "Ann" }))).toBeNull();
    }
  });

  it("does not announce a join of a member already present", () => {
    expect(presenceNoticeOf([ALICE, BOB], "alice", presence("join", BOB))).toBeNull();
  });

  it("does not announce a leave or rename of a member not present", () => {
    expect(presenceNoticeOf([ALICE], "alice", presence("leave", BOB))).toBeNull();
    expect(presenceNoticeOf([ALICE], "alice", presence("rename", BOB))).toBeNull();
  });

  it("does not announce a rename to the same name", () => {
    expect(presenceNoticeOf([ALICE, BOB], "alice", presence("rename", BOB))).toBeNull();
  });

  it("reaches the last message of each list", () => {
    expect(presenceNoticeOf([ALICE], "alice", presence("join", BOB), () => ALMOST_ONE)?.text).toBe(JOIN_MESSAGES.at(-1)!("Bob"));
    expect(presenceNoticeOf([ALICE, BOB], "alice", presence("leave", BOB), () => ALMOST_ONE)?.text).toBe(LEAVE_MESSAGES.at(-1)!("Bob"));
  });

  it("names the member in every message", () => {
    for (const message of [...JOIN_MESSAGES, ...LEAVE_MESSAGES]) {
      expect(message("Zed")).toContain("Zed");
    }
    for (const message of RENAME_MESSAGES) {
      expect(message("Old", "New")).toContain("Old");
      expect(message("Old", "New")).toContain("New");
    }
  });
});
