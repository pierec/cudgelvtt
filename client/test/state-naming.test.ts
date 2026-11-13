import { describe, expect, it } from "vitest";

import { isLostSoul, isValidDisplayName, nameRefusalMessage } from "../src/state/naming";

describe("display names", () => {
  it("recognizes a lost-soul name", () => {
    expect(isLostSoul("Lost soul #A1B2")).toBe(true);
    expect(isLostSoul("Lost soul #a1b2")).toBe(false);
    expect(isLostSoul("Alice")).toBe(false);
  });

  it("takes 1 to 40 characters", () => {
    expect(isValidDisplayName("")).toBe(false);
    expect(isValidDisplayName("A")).toBe(true);
    expect(isValidDisplayName("é".repeat(40))).toBe(true);
    expect(isValidDisplayName("x".repeat(41))).toBe(false);
  });

  it("explains a refusal, with a generic message for an unknown one", () => {
    expect(nameRefusalMessage("name_taken")).toMatch(/already goes by/);
    expect(nameRefusalMessage("whatever")).toMatch(/Try again/);
  });
});
