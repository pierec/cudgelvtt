import { describe, expect, it } from "vitest";

import { layout } from "../src/render/layout";
import { DEFAULT_PALETTE } from "../src/render/palette";
import { draw } from "../src/render/paint";
import { objectsOf, poi, room } from "./domain-fixtures";

interface Paint {
  color: string;
  alpha: number;
  width: number;
}

interface Recorder {
  canvas: { width: number; height: number };
  fillStyle: string;
  strokeStyle: string;
  globalAlpha: number;
  lineWidth: number;
  save(): void;
  restore(): void;
  fill(): void;
  stroke(): void;
  setTransform(): void;
  fillRect(): void;
  beginPath(): void;
  moveTo(): void;
  lineTo(): void;
  closePath(): void;
  ellipse(): void;
  strokeRect(): void;
  strokeText(): void;
  fillText(): void;
  drawImage(): void;
  translate(): void;
  rotate(): void;
  rect(): void;
  clip(): void;
  setLineDash(): void;
  measureText(text: string): { width: number };
}

function recorder(): { context: Recorder; fills: Paint[]; strokes: Paint[] } {
  const fills: Paint[] = [];
  const strokes: Paint[] = [];
  const stack: Array<Pick<Recorder, "fillStyle" | "strokeStyle" | "globalAlpha" | "lineWidth">> = [];
  const noop = () => {};

  const context: Recorder = {
    canvas: { width: 50, height: 50 },
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    save: () => stack.push({ fillStyle: context.fillStyle, strokeStyle: context.strokeStyle, globalAlpha: context.globalAlpha, lineWidth: context.lineWidth }),
    restore: () => {
      const previous = stack.pop();
      if (previous) Object.assign(context, previous);
    },
    fill: () => fills.push({ color: context.fillStyle, alpha: context.globalAlpha, width: context.lineWidth }),
    stroke: () => strokes.push({ color: context.strokeStyle, alpha: context.globalAlpha, width: context.lineWidth }),
    setTransform: noop,
    fillRect: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    closePath: noop,
    ellipse: noop,
    strokeRect: noop,
    strokeText: noop,
    fillText: noop,
    drawImage: noop,
    translate: noop,
    rotate: noop,
    rect: noop,
    clip: noop,
    setLineDash: noop,
    measureText: (text) => ({ width: text.length * 5 }),
  };

  return { context, fills, strokes };
}

describe("canvas paint order", () => {
  it("paints room fills, then the grid, then outlines and non-room objects", () => {
    const objects = objectsOf(room("r", 0, 0, 40, 40, {}, { color: "#123456" }), poi("gate", 10, 10, { z: -100 }, { color: "#ff0000" }));
    const items = layout(objects, (text) => text.length * 5);
    const { context, fills, strokes } = recorder();

    draw(context as unknown as CanvasRenderingContext2D, 1, { x: 0, y: 0, zoom: 1 }, DEFAULT_PALETTE, 10, items, objects, [], { get: () => undefined });

    expect(fills.map((fill) => fill.color)).toEqual(["#123456", "#ff0000"]);
    const grid = strokes.findIndex((stroke) => stroke.alpha < 1);

    expect(grid).toBe(0);
    expect(strokes[grid]).toMatchObject({ color: DEFAULT_PALETTE.grid, width: 1 });
    expect(strokes.slice(grid + 1)).toContainEqual(expect.objectContaining({ color: DEFAULT_PALETTE.outline, alpha: 1 }));
  });
});
