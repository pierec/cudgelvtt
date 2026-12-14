import { describe, expect, it, vi } from "vitest";

import { SQUARE_GUIDE } from "../src/domain/geometry";
import type { Objects } from "../src/domain/geometry";
import { hexLattice, hexSize, hexVertices } from "../src/domain/hex";
import type { HexOrientation, ImageObject } from "../src/domain/wire";
import { STILL } from "../src/render/animation/frame";
import { layout } from "../src/render/layout";
import type { RenderItem } from "../src/render/layout";
import { DEFAULT_PALETTE } from "../src/render/palette";
import { CHANGED_ALPHA, DELETING_ALPHA, draw, markLook, needsIconHalo, pulsedAlpha } from "../src/render/paint";
import type { Overlays, Scene } from "../src/render/paint";
import { PX_PER_UNIT, worldToScreen } from "../src/domain/view";
import { FALLBACK_FILL, LINE_DASH_PIXELS, POI_LABEL_SIZE, SELECTION_COLOR } from "../src/render/style";
import { frame, line, objectsOf, poi, point, room } from "./domain-fixtures";

const NO_OVERLAYS: Overlays = { selection: [], handles: [], drawing: null, sizeReadout: null, marquee: null, stroke: null, ruler: null };

function sceneOf(renderList: readonly RenderItem[], objects: Objects, zoom = 1): Scene {
  return { pixelRatio: 1, grid: SQUARE_GUIDE, view: { x: 0, y: 0, zoom }, palette: DEFAULT_PALETTE, renderList, objects, images: { get: () => undefined } };
}

interface Paint {
  color: string;
  alpha: number;
  width: number;
  dash: number[];
  paths: number;
}

interface Recorder {
  canvas: { width: number; height: number };
  fillStyle: string;
  strokeStyle: string;
  globalAlpha: number;
  lineWidth: number;
  lineDash: number[];
  paths: number;
  save(): void;
  restore(): void;
  fill(): void;
  stroke(): void;
  setTransform(): void;
  fillRect(): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  ellipse(): void;
  arc(): void;
  strokeRect(): void;
  strokeText(text: string, x: number, y: number): void;
  fillText(text: string, x: number, y: number): void;
  drawImage(): void;
  translate(): void;
  scale(): void;
  rotate(): void;
  rect(): void;
  clip(): void;
  setLineDash(dash: number[]): void;
  measureText(text: string): { width: number };
}

function recorder(): { context: Recorder; fills: Paint[]; strokes: Paint[] } {
  const fills: Paint[] = [];
  const strokes: Paint[] = [];
  const stack: Array<Pick<Recorder, "fillStyle" | "strokeStyle" | "globalAlpha" | "lineWidth" | "lineDash">> = [];
  const noop = () => {};

  const context: Recorder = {
    canvas: { width: 50, height: 50 },
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    lineDash: [],
    paths: 0,
    save: () => stack.push({ fillStyle: context.fillStyle, strokeStyle: context.strokeStyle, globalAlpha: context.globalAlpha, lineWidth: context.lineWidth, lineDash: context.lineDash }),
    restore: () => {
      const previous = stack.pop();
      if (previous) Object.assign(context, previous);
    },
    fill: () => fills.push({ color: context.fillStyle, alpha: context.globalAlpha, width: context.lineWidth, dash: context.lineDash, paths: context.paths }),
    stroke: () => strokes.push({ color: context.strokeStyle, alpha: context.globalAlpha, width: context.lineWidth, dash: context.lineDash, paths: context.paths }),
    setTransform: noop,
    fillRect: noop,
    beginPath: () => {
      context.paths = 0;
    },
    moveTo: () => {
      context.paths += 1;
    },
    lineTo: noop,
    closePath: noop,
    ellipse: noop,
    arc: () => {
      context.paths += 1;
    },
    strokeRect: noop,
    strokeText: noop,
    fillText: noop,
    drawImage: noop,
    translate: noop,
    scale: noop,
    rotate: noop,
    rect: noop,
    clip: noop,
    setLineDash: (dash) => {
      context.lineDash = [...dash];
    },
    measureText: (text) => ({ width: text.length * 5 }),
  };

  return { context, fills, strokes };
}

describe("painting the active hex guide", () => {
  const orientations: readonly HexOrientation[] = ["flat", "pointy"];

  it.each(orientations)("strokes the %s world lattice after pan, zoom and pixel scaling", (orientation) => {
    const view = { x: -101, y: -54, zoom: 0.75 };
    const pixelRatio = 2;
    const { context } = recorder();
    const moveTo = vi.fn<(x: number, y: number) => void>();
    context.canvas = { width: 500, height: 500 };
    context.moveTo = moveTo;
    const box = hexSize(orientation, 40);
    const { neighbor } = hexLattice(orientation, box);
    const first = hexVertices(orientation, box)[0]!;

    draw(context as unknown as CanvasRenderingContext2D, {
      ...sceneOf([], objectsOf()), grid: { kind: "hex", orientation, size: 40 }, view, pixelRatio,
    }, NO_OVERLAYS, STILL);

    const screen = worldToScreen(view, 3 * neighbor.x + first.x, 3 * neighbor.y + first.y);
    expect(moveTo.mock.calls.some(([x, y]) => Math.abs(x - screen.x * pixelRatio) < 1e-9 && Math.abs(y - screen.y * pixelRatio) < 1e-9)).toBe(true);
  });

  it.each(orientations)("paints a bounded, world-aligned %s repeat for size 2.5 at desktop resolution", (orientation) => {
    const { context } = recorder();
    const { context: tileContext, strokes } = recorder();
    const tile = { width: 0, height: 0, getContext: () => tileContext };
    const setTransform = vi.fn<(transform: DOMMatrix2DInit) => void>();
    const pattern = { setTransform };
    const createPattern = vi.fn(() => pattern);
    const fills: { style: unknown; bounds: number[] }[] = [];
    const fillRect = (...bounds: number[]) => fills.push({ style: context.fillStyle, bounds });
    const view = { x: -13, y: 7, zoom: 1 };
    const box = hexSize(orientation, 10);
    const { major, minor, inWorld } = hexLattice(orientation, box);
    const repeat = inWorld(2 * major, minor);
    const lineTo = vi.fn<(x: number, y: number) => void>();

    tileContext.lineTo = lineTo;
    Object.assign(context, { createPattern, fillRect, canvas: { width: 1920, height: 1080, ownerDocument: { createElement: () => tile } } });
    const scene = { ...sceneOf([], objectsOf()), grid: { kind: "hex", orientation, size: 2.5 } as const, view };
    draw(context as unknown as CanvasRenderingContext2D, scene, NO_OVERLAYS, STILL);
    draw(context as unknown as CanvasRenderingContext2D, { ...scene, view: { ...view, x: view.x - 11 } }, NO_OVERLAYS, STILL);

    const first = hexVertices(orientation, box)[1]!;
    expect(lineTo).toHaveBeenCalledWith(first.x, first.y);
    expect(strokes).toEqual([expect.objectContaining({ color: DEFAULT_PALETTE.grid, paths: expect.any(Number) })]);
    expect(strokes[0]!.paths).toBeGreaterThan(0);
    expect(strokes[0]!.paths).toBeLessThan(40);
    expect(createPattern).toHaveBeenCalledExactlyOnceWith(tile, "repeat");
    const transform = setTransform.mock.calls[0]![0];
    expect(transform.a! * tile.width).toBeCloseTo(repeat.x);
    expect(transform.d! * tile.height).toBeCloseTo(repeat.y);
    expect(transform.e).toBe(view.x % repeat.x);
    expect(transform.f).toBe(view.y % repeat.y);
    expect(setTransform.mock.calls[1]![0].e).toBe((view.x - 11) % repeat.x);
    expect(fills.filter((fill) => fill.style === pattern)).toEqual(Array(2).fill({ style: pattern, bounds: [0, 0, 1920, 1080] }));
  });

  it("paints the coverage of subpixel hex edges without tracing the cells", () => {
    const { context, strokes } = recorder();
    const colors: string[] = [];
    context.fillRect = () => { colors.push(context.fillStyle); };
    const scene = { ...sceneOf([], objectsOf(), 0.1), grid: { kind: "hex", orientation: "flat", size: 1e-200 } as const };
    draw(context as unknown as CanvasRenderingContext2D, scene, NO_OVERLAYS, STILL);

    expect(colors).toEqual([DEFAULT_PALETTE.background, DEFAULT_PALETTE.grid]);
    expect(strokes).toEqual([]);
  });
});

describe("canvas paint order", () => {
  it("paints room fills, then the grid, then outlines and non-room objects", () => {
    const objects = objectsOf(room("r", 0, 0, 40, 40, {}, { color: "#123456" }), poi("gate", 10, 10, { z: -100 }, { color: "#ff0000" }));
    const items = layout(objects, (text) => text.length * 5);
    const { context, fills, strokes } = recorder();

    draw(context as unknown as CanvasRenderingContext2D, sceneOf(items, objects), NO_OVERLAYS, STILL);

    expect(fills.map((fill) => fill.color)).toEqual(["#123456", "#ff0000"]);
    const grid = strokes.findIndex((stroke) => stroke.alpha < 1);

    expect(grid).toBe(0);
    expect(strokes[grid]).toMatchObject({ color: DEFAULT_PALETTE.grid, width: 1 });
    expect(strokes.slice(grid + 1)).toContainEqual(expect.objectContaining({ color: DEFAULT_PALETTE.outline, alpha: 1 }));
  });

  it("paints a halo under its object and a ghost over the objects", () => {
    const objects = objectsOf(poi("p", 10, 10, {}, { color: "#ff0000" }));
    const items = layout(objects, (text) => text.length * 5);
    const { context, strokes } = recorder();

    draw(context as unknown as CanvasRenderingContext2D, sceneOf(items, objects), NO_OVERLAYS, { looks: new Map([["p", { halo: 0.4 }]]), ghosts: [{ item: items[0]!, alpha: 0.3 }] });

    const halo = strokes.findIndex((stroke) => stroke.color === DEFAULT_PALETTE.highlight);
    const outline = strokes.findIndex((stroke) => stroke.color === DEFAULT_PALETTE.outline && stroke.alpha === 1);
    const ghost = strokes.findIndex((stroke) => stroke.color === DEFAULT_PALETTE.outline && stroke.alpha === 0.3);

    expect(strokes[halo]).toMatchObject({ alpha: 0.4 });
    expect(halo).toBeLessThan(outline);
    expect(outline).toBeLessThan(ghost);
  });
});

describe("canvas paint of a decorated line", () => {
  it("strokes a double line's rails with its dash in CSS pixels, and its ticks solid", () => {
    const object = line("l", 1, 1, [{ dx: 0, dy: 0 }, { dx: 20, dy: 0 }]);
    const decorated = { ...object, props: { ...object.props, dash: "dashed" as const, color: "#123456", decorations: ["double" as const, "crossed" as const] } };
    const objects = objectsOf(decorated);
    const { context, strokes } = recorder();

    const scale = 2 * PX_PER_UNIT;

    draw(context as unknown as CanvasRenderingContext2D, sceneOf(layout(objects, (text) => text.length * 5, scale), objects, 2), NO_OVERLAYS, STILL);

    const inked = strokes.filter((stroke) => stroke.color === "#123456");

    expect(inked).toEqual([
      expect.objectContaining({ dash: [LINE_DASH_PIXELS.dash / scale, LINE_DASH_PIXELS.gap / scale], paths: 2 }),
      expect.objectContaining({ dash: [], paths: 2 }),
    ]);
  });
});

describe("canvas paint of what the canvas shows", () => {
  const fillsOf = (objects: Objects, looks = STILL): string[] => {
    const items = layout(objects, (text) => text.length * 5);
    const { context, fills } = recorder();

    draw(context as unknown as CanvasRenderingContext2D, sceneOf(items, objects), NO_OVERLAYS, looks);

    return fills.map((fill) => fill.color);
  };

  it("skips an object wholly off the canvas", () => {
    expect(fillsOf(objectsOf(poi("near", 2, 2, {}, { color: "#ff0000" }), poi("far", 500, 500, {}, { color: "#00ff00" })))).toEqual(["#ff0000"]);
  });

  it("paints an object off the canvas whose label reaches onto it", () => {
    expect(fillsOf(objectsOf(poi("far", 30, 2, {}, { color: "#00ff00", label: "a long label reaching back", label_at: { dx: -20, dy: 0 } })))).toEqual(["#00ff00"]);
  });

  it("paints an animated object off the canvas, since its look may move it on", () => {
    const looks = { looks: new Map([["far", { offset: { x: -495, y: -495 } }]]), ghosts: [] };

    expect(fillsOf(objectsOf(poi("far", 500, 500, {}, { color: "#00ff00" })), looks)).toEqual(["#00ff00"]);
  });
});

describe("canvas paint of unconfirmed work", () => {
  const marks = { changed: new Set(["c"]), deleting: new Set(["d"]) };

  it("fades a changed object and ghosts a deleting one more, ruling them in wet ink and blood", () => {
    expect(markLook(marks, "c")).toEqual({ alpha: CHANGED_ALPHA, rule: "unconfirmed" });
    expect(markLook(marks, "d")).toEqual({ alpha: DELETING_ALPHA, rule: "withdrawn" });
    expect(markLook(marks, "plain")).toEqual({ alpha: 1, rule: null });
    expect(CHANGED_ALPHA).toBeCloseTo(0.55);
    expect(DELETING_ALPHA).toBeCloseTo(0.22);
  });

  it("paints a marked object faded and rules it with a dashed outline in its mark's color", () => {
    const objects = objectsOf(poi("c", 2, 2, {}, { color: "#ff0000" }), poi("d", 6, 6, {}, { color: "#00ff00" }));
    const items = layout(objects, (text) => text.length * 5);
    const { context, fills, strokes } = recorder();

    draw(context as unknown as CanvasRenderingContext2D, { ...sceneOf(items, objects), unconfirmed: marks }, NO_OVERLAYS, STILL);

    expect(fills).toContainEqual(expect.objectContaining({ color: "#ff0000", alpha: CHANGED_ALPHA }));
    expect(fills).toContainEqual(expect.objectContaining({ color: "#00ff00", alpha: DELETING_ALPHA }));
    expect(strokes).toContainEqual(expect.objectContaining({ color: DEFAULT_PALETTE.unconfirmed, alpha: 1 }));
    expect(strokes).toContainEqual(expect.objectContaining({ color: DEFAULT_PALETTE.withdrawn, alpha: 1 }));
  });
});

describe("canvas paint of a beckon", () => {
  const beckoned = (halos: [string, number][], spots: { x: number; y: number; halo: number }[] = []): Overlays => ({ ...NO_OVERLAYS, beckons: { halos: new Map(halos), spots } });

  it("glows a beckoned line along its drawn path with the halo and no wet-ink rule", () => {
    const objects = objectsOf(line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 10, dy: 0 }]));
    const items = layout(objects, (text) => text.length * 5);
    const { context, strokes } = recorder();

    draw(context as unknown as CanvasRenderingContext2D, sceneOf(items, objects), beckoned([["l", 0.5]]), STILL);

    expect(strokes).toContainEqual(expect.objectContaining({ color: DEFAULT_PALETTE.highlight, alpha: 0.5, dash: [], paths: 1 }));
    expect(strokes.filter((stroke) => stroke.color === DEFAULT_PALETTE.unconfirmed)).toEqual([]);
  });

  it("keeps a beckoned object's own paint at full strength", () => {
    const objects = objectsOf(poi("p", 10, 10, {}, { color: "#ff0000" }));
    const items = layout(objects, (text) => text.length * 5);
    const { context, fills } = recorder();

    draw(context as unknown as CanvasRenderingContext2D, sceneOf(items, objects), beckoned([["p", 0.5]]), STILL);

    expect(fills).toContainEqual(expect.objectContaining({ color: "#ff0000", alpha: 1 }));
  });

  it("rings a beckoned point in flame, in its pulsing glow", () => {
    const objects = objectsOf();
    const { context, strokes } = recorder();

    draw(context as unknown as CanvasRenderingContext2D, sceneOf([], objects), beckoned([], [{ x: 5, y: 5, halo: 0.3 }]), STILL);

    const flame = strokes.filter((stroke) => stroke.color === DEFAULT_PALETTE.highlight);
    expect(flame.map((stroke) => stroke.alpha)).toEqual([0.3, 1]);
  });
});

describe("canvas paint of a drop-point marker", () => {
  const marker = (): ImageObject => ({ id: "i", kind: "image", parent: "", x: 2, y: 2, w: 0, h: 0, rot: 0, z: 1, props: { file: "", natural_w: 0, natural_h: 0, label: "" } });

  function paintedAt(now: number, pulsing: boolean) {
    const objects = objectsOf(marker());
    const items = layout(objects, (text) => text.length * 5, PX_PER_UNIT, () => ({ placement: "drop", pulsing }));
    const { context, fills, strokes } = recorder();

    draw(context as unknown as CanvasRenderingContext2D, { ...sceneOf(items, objects), unconfirmed: { changed: new Set(["i"]), deleting: new Set() }, now }, NO_OVERLAYS, STILL);

    return { fills, strokes };
  }

  it("paints a card outlined in ink with a picture glyph in label ink, never a picture", () => {
    const { fills, strokes } = paintedAt(0, false);

    expect(fills.map((fill) => fill.color)).toEqual([FALLBACK_FILL, DEFAULT_PALETTE.text, DEFAULT_PALETTE.text]);
    expect(strokes.map((stroke) => stroke.color)).toContain(DEFAULT_PALETTE.outline);
  });

  it("holds still at its mark's alpha without motion", () => {
    expect(paintedAt(0, false).fills[0]!.alpha).toBeCloseTo(CHANGED_ALPHA);
    expect(paintedAt(800, false).fills[0]!.alpha).toBeCloseTo(CHANGED_ALPHA);
  });

  it("pulses between its mark's alpha and full strength", () => {
    expect(paintedAt(0, true).fills[0]!.alpha).toBeCloseTo(1);
    expect(paintedAt(800, true).fills[0]!.alpha).toBeCloseTo(CHANGED_ALPHA);
    expect(pulsedAlpha(CHANGED_ALPHA, 400)).toBeCloseTo((1 + CHANGED_ALPHA) / 2);
  });
});

describe("canvas paint of selection", () => {
  it("marks an ellipse POI by its box", () => {
    const objects = objectsOf(poi("p", 0, 0, { w: 20, h: 20 }, { shape: "ellipse" }));
    const { context, strokes } = recorder();

    draw(context as unknown as CanvasRenderingContext2D, sceneOf(layout(objects, (text) => text.length * 5), objects), { ...NO_OVERLAYS, selection: ["p"] }, STILL);

    expect(strokes.find((stroke) => stroke.color === SELECTION_COLOR)?.paths).toBe(1);
  });
});

describe("canvas paint of POI icons", () => {
  it("paints a point POI's icon in its color in place of its dot, outlined in ink", () => {
    const objects = objectsOf({ ...point("w", 10, 10), props: { shape: "point", label: "", color: "#ff0000", icon: "star" } });
    const { context, fills, strokes } = recorder();

    draw(context as unknown as CanvasRenderingContext2D, sceneOf(layout(objects, (text) => text.length * 5), objects), NO_OVERLAYS, STILL);

    expect(fills.map((fill) => fill.color)).toEqual(["#ff0000"]);
    expect(strokes.at(-1)).toMatchObject({ color: DEFAULT_PALETTE.outline, width: 1 / PX_PER_UNIT });
  });

  it("paints an ellipse POI's icon in ink over its fill", () => {
    const objects = objectsOf(poi("p", 0, 0, { w: 20, h: 20 }, { color: "#ff0000", shape: "ellipse", icon: "circle" }));
    const { context, fills } = recorder();

    draw(context as unknown as CanvasRenderingContext2D, sceneOf(layout(objects, (text) => text.length * 5), objects), NO_OVERLAYS, STILL);

    expect(fills.map((fill) => fill.color)).toEqual(["#ff0000", DEFAULT_PALETTE.text]);
  });

  it("paints a box POI's icon in ink, haloed in paper only on a dark fill", () => {
    const halosOn = (color: string, w: number): number[] => {
      const objects = objectsOf(poi("p", 0, 0, { w, h: w }, { color, icon: "square" }));
      const { context, fills, strokes } = recorder();

      draw(context as unknown as CanvasRenderingContext2D, sceneOf(layout(objects, (text) => text.length * 5), objects), NO_OVERLAYS, STILL);
      expect(fills.map((fill) => fill.color)).toEqual([color, DEFAULT_PALETTE.text]);

      return strokes.filter((stroke) => stroke.color === DEFAULT_PALETTE.background).map((stroke) => stroke.width);
    };

    expect(halosOn("#c9a66b", 20)).toEqual([]);
    expect(halosOn("#d9d2c3", 20)).toEqual([]);
    expect(halosOn("#2b2420", 20)).toHaveLength(1);
  });

  it("halos a dark POI's icon at three fifths of a label's halo, whatever its size", () => {
    const halo = (w: number): number | undefined => {
      const objects = objectsOf(poi("p", 0, 0, { w, h: w }, { color: "#2b2420", icon: "star" }));
      const { context, strokes } = recorder();

      draw(context as unknown as CanvasRenderingContext2D, sceneOf(layout(objects, (text) => text.length * 5), objects), NO_OVERLAYS, STILL);

      return strokes.find((stroke) => stroke.color === DEFAULT_PALETTE.background)?.width;
    };

    expect(halo(4)).toBeCloseTo((POI_LABEL_SIZE / 4) * 0.6);
    expect(halo(100)).toBeCloseTo((POI_LABEL_SIZE / 4) * 0.6);
  });

  it("asks a halo where ink falls short of 3:1 on the fill, or the fill cannot be judged", () => {
    expect(needsIconHalo("#2b2420", DEFAULT_PALETTE.text)).toBe(true);
    expect(needsIconHalo("#8c3a2e", DEFAULT_PALETTE.text)).toBe(true);
    expect(needsIconHalo("#6f8fa6", DEFAULT_PALETTE.text)).toBe(false);
    expect(needsIconHalo("#ffffff", DEFAULT_PALETTE.text)).toBe(false);
    expect(needsIconHalo("tomato", DEFAULT_PALETTE.text)).toBe(true);
  });
});

describe("canvas paint of a frame's scale legend", () => {
  const textMeasure = (text: string, size: number): number => text.length * size * 0.5;
  const INK = "#2a4d69";

  function glyphStrokes(scales: object): Paint[] {
    const crypt = frame("f", 0, 0, 100, 60, {}, { color: INK, ...scales });
    const objects = objectsOf(crypt);
    const { context, strokes } = recorder();

    draw(context as unknown as CanvasRenderingContext2D, sceneOf(layout(objects, textMeasure), objects), NO_OVERLAYS, STILL);

    return strokes.filter((stroke) => stroke.color === INK && stroke.dash.length === 0);
  }

  it("strokes a glyph in the frame's ink for each scale it sets", () => {
    const glyphs = glyphStrokes({ square_scale: { amount: 1.5, unit: "m" }, hex_scale: { amount: 6, unit: "mi" } });

    expect(glyphs).toHaveLength(2);
    expect(glyphs[0]?.width).toBeCloseTo(1.2 / PX_PER_UNIT);
  });

  it("strokes no glyph for a frame that sets none", () => {
    expect(glyphStrokes({})).toEqual([]);
  });
});

describe("painting the ruler's measure", () => {
  const ruler = { from: { x: 0, y: 0 }, to: { x: 30, y: 40 }, text: "5 sq", step: null };

  it("keeps the line and its dash the same CSS pixels at every zoom", () => {
    const { context, strokes } = recorder();

    draw(context as unknown as CanvasRenderingContext2D, sceneOf([], objectsOf(), 2), { ...NO_OVERLAYS, ruler }, STILL);

    const ink = strokes.find((stroke) => stroke.color === DEFAULT_PALETTE.text && stroke.dash.length === 2);
    expect(ink?.width).toBeCloseTo(1 / 8);
    expect(ink?.alpha).toBeLessThan(1);
    expect(ink?.dash[0]).toBeCloseTo(6 / 8);
  });
});
