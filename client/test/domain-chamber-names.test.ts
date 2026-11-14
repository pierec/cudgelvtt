import { describe, expect, it } from "vitest";

import { ADJECTIVES, PLACES, generateChamberName } from "../src/domain/chamber-names";

const MAX_CHAMBER_NAME_LENGTH = 120;

function sequence(...values: number[]): () => number {
  let next = 0;
  return () => values[next++]!;
}

describe("generated chamber names", () => {
  it("names an adjective and a place", () => {
    expect(generateChamberName(sequence(0, 0))).toBe(`The ${ADJECTIVES[0]} ${PLACES[0]}`);
  });

  it("reaches the last word of each list", () => {
    const almostOne = 1 - Number.EPSILON;
    expect(generateChamberName(sequence(almostOne, almostOne))).toBe(`The ${ADJECTIVES.at(-1)} ${PLACES.at(-1)}`);
  });

  it("stays within the chamber name limit for every combination", () => {
    const longest = Math.max(...ADJECTIVES.map((a) => a.length)) + Math.max(...PLACES.map((p) => p.length));
    expect("The  ".length + longest).toBeLessThanOrEqual(MAX_CHAMBER_NAME_LENGTH);
  });

  it("uses single words without repeats", () => {
    for (const words of [ADJECTIVES, PLACES]) {
      expect(new Set(words).size).toBe(words.length);
      expect(words.every((w) => /^[A-Z][a-z]+$/.test(w))).toBe(true);
    }
    expect(ADJECTIVES.filter((word) => PLACES.includes(word))).toEqual([]);
  });
});
