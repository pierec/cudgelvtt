import { describe, expect, it } from "vitest";

import type { Scales } from "../src/domain/scale";
import type { HexObject } from "../src/domain/wire";
import type { Mode } from "../src/tools/context";
import { RULER_TOOL } from "../src/tools/ruler";
import { frame } from "./domain-fixtures";
import { at, fakeContext, NO_MODIFIERS } from "./tools-fake-context";

const CHAMBER: Scales = { square_scale: { amount: 5, unit: "ft" }, hex_scale: { amount: 6, unit: "mi" } };

function hex(size: number): HexObject {
  return { id: "t", kind: "hex", parent: "", x: 60, y: 60, w: size, h: size * (Math.sqrt(3) / 2), rot: 0, z: 1, props: { orientation: "flat", label: "", color: "#d9d2c3" } };
}

function measuring(board: ReturnType<typeof fakeContext>, from: { x: number; y: number }, to: { x: number; y: number }): Mode {
  const started = RULER_TOOL.click(board.ctx, from, NO_MODIFIERS).mode;
  expect(started).toBeDefined();

  return started!.hover!(board.ctx, at(to.x, to.y));
}

describe("the ruler's reading", () => {
  it("reads the square scale in force at its anchor and names its step", () => {
    const board = fakeContext([frame("c", 20, 20, 120, 80, {}, { square_scale: { amount: 1.5, unit: "m" } })], { scales: CHAMBER });
    const mode = measuring(board, { x: 50, y: 50 }, { x: 290, y: 150 });

    expect(mode.overlay(board.ctx).ruler).toMatchObject({ text: "39 m", step: { cell: "square", text: "1.5 m" } });
  });

  it("reads plain squares and names no step with no scale set", () => {
    const board = fakeContext([]);
    const mode = measuring(board, { x: 100, y: 100 }, { x: 130, y: 140 });

    expect(mode.overlay(board.ctx).ruler).toMatchObject({ text: "5 sq", step: null });
  });

  it("keeps the step its anchor's hex had when the measurement began", () => {
    const board = fakeContext([hex(40)], { scales: CHAMBER });
    const mode = measuring(board, { x: 80, y: 77.3205 }, { x: 110, y: 117.3205 });

    board.receive(hex(60));

    expect(mode.overlay(board.ctx).ruler).toMatchObject({ text: "8.67 mi", step: { cell: "hex", text: "6 mi" } });
  });
});
