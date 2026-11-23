import { describe, expect, it } from "vitest";

import { Naming } from "../src/state/naming.svelte";
import type { Storage } from "../src/state/ports";

const LOST_SOUL = "Lost soul #A1B2";

function named(remembered = "") {
  const stored = new Map<string, string>();
  const requests: string[] = [];
  const refusedCodes: string[] = [];
  let answer: string | null = null;
  let release: (() => void) | null = null;

  if (remembered !== "") {
    stored.set("cudgelvtt.name", remembered);
  }

  const storage: Storage = {
    get: (key) => stored.get(key) ?? null,
    set: (key, value) => !!stored.set(key, value),
  };

  const naming = new Naming({
    rename: (name) => {
      requests.push(name);

      return new Promise((resolve) => {
        release = () => resolve(answer);
      });
    },
    storage,
    refused: (code) => void refusedCodes.push(code),
  });

  const answerWith = (refusal: string | null): void => {
    answer = refusal;
  };

  const settle = async (): Promise<void> => {
    release?.();
    await Promise.resolve();
    await Promise.resolve();
  };

  return { naming, stored, requests, refusedCodes, answerWith, settle };
}

describe("Naming", () => {
  it("applies the remembered name without a prompt", async () => {
    const { naming, requests, settle } = named("Alice");

    naming.nameIfLostSoul(LOST_SOUL);
    await settle();

    expect(requests).toEqual(["Alice"]);
    expect(naming.prompt.open).toBe(false);
  });

  it("opens the prompt when no name is remembered", () => {
    const { naming, requests } = named();

    naming.nameIfLostSoul(LOST_SOUL);

    expect(naming.prompt).toEqual({ open: true, name: "", refusal: "" });
    expect(requests).toEqual([]);
  });

  it("leaves a member with a chosen name alone", () => {
    const { naming } = named();

    naming.nameIfLostSoul("Alice");

    expect(naming.prompt.open).toBe(false);
  });

  it("opens the prompt with the refusal when the remembered name is refused", async () => {
    const { naming, answerWith, settle } = named("Alice");
    answerWith("name_taken");

    naming.nameIfLostSoul(LOST_SOUL);
    await settle();

    expect(naming.prompt.open).toBe(true);
    expect(naming.prompt.refusal).toMatch(/already goes by/);
  });

  it("keeps a refused prompted name in the prompt", async () => {
    const { naming, answerWith, settle } = named();
    answerWith("name_taken");
    naming.renameSelf("Bob");

    void naming.take("Alice", true);
    await settle();

    expect(naming.prompt).toEqual({ open: true, name: "Bob", refusal: "Someone here already goes by that name." });
  });

  it("takes a name, remembers it and closes the prompt", async () => {
    const { naming, stored, settle } = named();
    naming.renameSelf("Bob");

    void naming.take("Alice", true);
    await settle();

    expect(stored.get("cudgelvtt.name")).toBe("Alice");
    expect(naming.prompt.open).toBe(false);
  });

  it("refuses an invalid name without a request", async () => {
    const { naming, requests } = named();
    naming.renameSelf("Bob");

    await naming.take("", true);

    expect(requests).toEqual([]);
    expect(naming.prompt.refusal).toBe("Enter a name of 1 to 40 characters.");
    expect(naming.prompt.open).toBe(true);
  });

  it("closes the prompt and reports a session that has ended", async () => {
    const { naming, refusedCodes, answerWith, settle } = named();
    answerWith("invalid_session");
    naming.renameSelf("Bob");

    void naming.take("Alice", true);
    await settle();

    expect(naming.prompt.open).toBe(false);
    expect(refusedCodes).toEqual(["invalid_session"]);
  });

  it("handles each lost-soul name once", () => {
    const { naming } = named();

    naming.nameIfLostSoul(LOST_SOUL);
    naming.close();
    naming.nameIfLostSoul(LOST_SOUL);

    expect(naming.prompt.open).toBe(false);

    naming.nameIfLostSoul("Lost soul #C3D4");

    expect(naming.prompt.open).toBe(true);
  });

  it("does nothing for a second name while one is pending", async () => {
    const { naming, requests, settle } = named();

    void naming.take("Alice", true);
    void naming.take("Bob", true);
    await settle();

    expect(requests).toEqual(["Alice"]);
  });
});
