import { describe, expect, it } from "vitest";

import { SKULL_MESSAGES, skullNoticesOf } from "../src/domain/skull-notices";
import type { Peer } from "../src/domain/wire";
import { opEvent } from "./domain-fixtures";

const ALICE: Peer = { client_id: "alice", name: "Alice" };
const BOB: Peer = { client_id: "bob", name: "Bob" };
const LAST_PHRASE = 1 - Number.EPSILON;

function toggle(clientId: string, skull: boolean) {
  return opEvent(3, { op_id: "skull", type: "meta", patch: { skull } }, [], clientId);
}

describe("skull notices", () => {
  it("names the member who acted, from the roster of the event", () => {
    const notices = skullNoticesOf([ALICE, BOB], toggle("bob", true), () => 0);

    expect(notices).toEqual([{ name: "Bob", text: SKULL_MESSAGES[0]!("Bob") }]);
    expect(notices[0]).not.toHaveProperty("status");
  });

  it("announces the acting member's own toggle", () => {
    expect(skullNoticesOf([ALICE, BOB], toggle("alice", false), () => 0)[0]?.text).toBe(SKULL_MESSAGES[0]!("Alice"));
  });

  it("says nothing for another kind of op or an actor without a peer", () => {
    const gridChange = opEvent(4, { op_id: "grid", type: "meta", patch: { grid_period: 25 } }, [], "bob");
    expect(skullNoticesOf([ALICE, BOB], gridChange)).toEqual([]);
    expect(skullNoticesOf([ALICE], toggle("bob", true))).toEqual([]);
  });

  it("gives every toggle its own notice", () => {
    const first = skullNoticesOf([ALICE], toggle("alice", true), () => 0);
    const second = skullNoticesOf([ALICE], toggle("alice", false), () => 0);

    expect([...first, ...second]).toHaveLength(2);
  });

  it("picks a phrase locally that always names the member", () => {
    expect(skullNoticesOf([ALICE, BOB], toggle("bob", true), () => LAST_PHRASE)[0]?.text).toBe(SKULL_MESSAGES.at(-1)!("Bob"));

    for (const message of SKULL_MESSAGES) {
      expect(message("Zed")).toContain("Zed");
    }
  });

  it("leaves the op event alone, carrying no notice text", () => {
    const event = toggle("bob", true);
    const before = structuredClone(event);
    const [notice] = skullNoticesOf([ALICE, BOB], event, () => 0);

    expect(event).toEqual(before);
    expect(notice?.text).toBeTruthy();
    expect(JSON.stringify(event)).not.toContain(notice!.text);
  });
});
