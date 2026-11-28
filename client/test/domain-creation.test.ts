import { describe, expect, it } from "vitest";
import { createFailure, creationMode, creationRequest, GENERIC_CREATE_FAILURE } from "../src/domain/creation";

describe("creation mode", () => {
  it("reads a declared danake mode", () => {
    expect(creationMode("danake")).toBe("danake");
  });

  it("falls back to free for anything else", () => {
    expect(creationMode(undefined)).toBe("free");
    expect(creationMode("free")).toBe("free");
    expect(creationMode("{{creation}}")).toBe("free");
  });
});

describe("creation failures", () => {
  it("names a refused danake in the ferryman's words", () => {
    expect(createFailure("invalid_danake")).toBe("The ferryman does not take that coin.");
  });

  it("falls back for unknown or missing codes", () => {
    expect(createFailure("nonsense")).toBe(GENERIC_CREATE_FAILURE);
    expect(createFailure(undefined)).toBe(GENERIC_CREATE_FAILURE);
  });
});

describe("creation request", () => {
  it("sends the name alone on a free server", () => {
    expect(creationRequest("The Iron Vault", "free", "BONE-COIN-7")).toEqual({ name: "The Iron Vault" });
  });

  it("carries the danake as written on a danake server", () => {
    expect(creationRequest("The Iron Vault", "danake", "bone-coin 7")).toEqual({ name: "The Iron Vault", danake: "bone-coin 7" });
  });
});
