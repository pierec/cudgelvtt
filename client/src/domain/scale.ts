// Scales read world lengths as in-game distances: so many of a unit to one square, or to one step between neighbouring
// hex centres ([SCALE-1]). A scale changes only the numbers shown; nothing moves or resizes, and nothing converts.

import { frameAt, GRID_PERIOD, hexAt } from "./geometry";
import type { Objects, Size } from "./geometry";
import { HEX_RATIO, hexGuideOf } from "./hex";
import type { BoardObject, ChamberMeta, FrameObject, FrameProps, HexProps, NewObject, Point, Scale } from "./wire";

export type Cell = "square" | "hex";

// The scales in force somewhere, each null when none is ([SCALE-5]).
export interface Scales {
  square_scale: Scale | null;
  hex_scale: Scale | null;
}

export const NO_SCALES: Scales = { square_scale: null, hex_scale: null };

export const MAX_SCALE_UNIT_LENGTH = 16;

// What the board calls a scale field's text that it cannot read ([SCALE-30]).
export const SCALE_UNREADABLE = "scale_unreadable";

// A positive number with `.` or `,` as its decimal mark, then the unit, spaces around either ignored ([SCALE-29]).
const SCALE_TEXT = /^\s*(\d+(?:[.,]\d+)?|[.,]\d+)(?![\d.,])\s*(.*?)\s*$/u;

// What a chamber name may not hold, which a unit may not either ([SCALE-7], [CHAM-1k]).
const REFUSED_IN_UNIT = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/u;

export function chamberScales(meta: Pick<ChamberMeta, "square_scale" | "hex_scale">): Scales {
  return { square_scale: meta.square_scale ?? null, hex_scale: meta.hex_scale ?? null };
}

function isUnit(unit: string): boolean {
  const length = [...unit].length;

  return length >= 1 && length <= MAX_SCALE_UNIT_LENGTH && !REFUSED_IN_UNIT.test(unit);
}

// The scale a field's text reads as, or null when it reads as none the server would keep ([SCALE-29], [SCALE-7]).
export function readScale(text: string): Scale | null {
  const match = SCALE_TEXT.exec(text);
  if (!match) {
    return null;
  }

  const amount = Number(match[1]!.replace(",", "."));
  const unit = match[2]!;

  return Number.isFinite(amount) && amount > 0 && isUnit(unit) ? { amount, unit } : null;
}

// A number in plain decimal notation, never in exponent form: 1e-7 is `0.0000001`.
export function plainDecimal(value: number): string {
  const text = String(value);
  const exponent = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (!exponent) {
    return text;
  }

  const [, sign, lead, rest = "", power] = exponent;
  const digits = `${lead}${rest}`;
  const point = 1 + Number(power);

  if (point <= 0) {
    return `${sign}0.${"0".repeat(-point)}${digits}`;
  }

  if (point >= digits.length) {
    return `${sign}${digits}${"0".repeat(point - digits.length)}`;
  }

  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}

// A scale as it is shown, its amount in full ([SCALE-41]): `0.125 ft`.
export function scaleText(scale: Scale): string {
  return `${plainDecimal(scale.amount)} ${scale.unit}`;
}

export function sameScale(a: Scale | null, b: Scale | null): boolean {
  return a === b || (a !== null && b !== null && a.amount === b.amount && a.unit === b.unit);
}

// What a scale field's committed text comes to against the scale it holds ([SCALE-28], [SCALE-30]): nothing when it
// reads as that scale, a refusal when it reads as none, else the scale to send, null for a cleared field.
export type ScaleCommit = { kind: "unchanged" } | { kind: "unreadable" } | { kind: "changed"; scale: Scale | null };

export function committedScale(text: string, held: Scale | null): ScaleCommit {
  const scale = text.trim() === "" ? null : readScale(text);

  if (scale === null && text.trim() !== "") {
    return { kind: "unreadable" };
  }

  return sameScale(scale, held) ? { kind: "unchanged" } : { kind: "changed", scale };
}

// How world lengths read: in squares or in steps of a hex, `step` world units each, under `scale` when one applies
// ([SCALE-8], [SCALE-9]); with none they read in plain `sq` or `hex`.
export interface Reading {
  cell: Cell;
  step: number;
  scale: Scale | null;
}

export function squareReading(scale: Scale | null): Reading {
  return { cell: "square", step: GRID_PERIOD, scale };
}

export const PLAIN_SQUARES: Reading = squareReading(null);

// One step between neighbouring centres of `hex`: its longer span times √3/2, about 34.64 for size 40 ([SCALE-9]).
export function hexStep(hex: Size & { props: HexProps }): number {
  return hexGuideOf(hex).size * HEX_RATIO;
}

export function hexReading(hex: Size & { props: HexProps }, scale: Scale | null): Reading {
  return { cell: "hex", step: hexStep(hex), scale };
}

export function readingUnit(reading: Reading): string {
  return reading.scale?.unit ?? (reading.cell === "square" ? "sq" : "hex");
}

// A size rounds to the nearest shown amount; a ruler reading never falls short, so it rounds up.
export type Rounding = "nearest" | "up";

// The amount a world length reads as, keeping two decimals below 10, one below 100 and none from there ([SCALE-10]).
// A length exact in the world but a hair off in floating point rounds as the exact one.
export function shownAmount(world: number, reading: Reading, rounding: Rounding = "nearest"): number {
  const amount = (world / reading.step) * (reading.scale?.amount ?? 1);
  const magnitude = Math.abs(amount);
  const factor = magnitude < 10 ? 100 : magnitude < 100 ? 10 : 1;
  const scaled = Number((amount * factor).toPrecision(12));

  return (rounding === "up" ? Math.ceil(scaled) : Math.round(scaled)) / factor;
}

export function amountText(world: number, reading: Reading, rounding: Rounding = "nearest"): string {
  return plainDecimal(shownAmount(world, reading, rounding));
}

// A world length with its unit: 40 world units read `20 ft` under `5 ft` and `4 sq` under none.
export function lengthText(world: number, reading: Reading, rounding: Rounding = "nearest"): string {
  return `${amountText(world, reading, rounding)} ${readingUnit(reading)}`;
}

// A size readout: `4 × 3 sq` ([UI-25c]).
export function sizeText(size: Size, reading: Reading): string {
  return `${amountText(size.w, reading)} × ${amountText(size.h, reading)} ${readingUnit(reading)}`;
}

// The world length a size typed as an amount stands for: `current` itself when typed as the amount it shows
// ([SCALE-22]), else the nearest hundredth of a world unit ([SCALE-23]).
export function typedLength(typed: number, current: number | undefined, reading: Reading): number {
  if (current !== undefined && typed === shownAmount(current, reading)) {
    return current;
  }

  return Math.round(Number(((typed / (reading.scale?.amount ?? 1)) * reading.step * 100).toPrecision(12))) / 100;
}

// What one step is worth, shown beside a reading under a set scale: `⬡ = 6 mi` ([SCALE-14], [SCALE-24]).
export interface StepLine {
  cell: Cell;
  text: string;
}

export function stepLine(cell: Cell, scale: Scale | null): StepLine | null {
  return scale && { cell, text: scaleText(scale) };
}

// The scales in force in `frame`: those it carries, else the chamber's; outside every frame, the chamber's ([SCALE-5]).
export function scalesIn(frame: { props: FrameProps } | null, chamber: Scales): Scales {
  return {
    square_scale: frame?.props.square_scale ?? chamber.square_scale,
    hex_scale: frame?.props.hex_scale ?? chamber.hex_scale,
  };
}

// The scales a frame sets itself, each null where it follows the chamber ([SCALE-4]).
export function ownScales(frame: { props: FrameProps }): Scales {
  return scalesIn(frame, NO_SCALES);
}

// A frame's props setting each scale `change` lists, or setting none of it where it lists null ([SCALE-35]).
export function withFrameScales(props: FrameProps, change: Partial<Scales>): FrameProps {
  const changed: FrameProps = { ...props };

  for (const key of ["square_scale", "hex_scale"] as const) {
    const scale = change[key];

    if (scale) {
      changed[key] = scale;
    } else if (scale === null) {
      delete changed[key];
    }
  }

  return changed;
}

// What a frame's legend lists: the scales it sets, the square's first ([SCALE-38]).
export function frameLegend(frame: { props: FrameProps }): StepLine[] {
  const own = ownScales(frame);

  return [stepLine("square", own.square_scale), stepLine("hex", own.hex_scale)].filter((entry) => entry !== null);
}

// How a ruler measurement anchored at `anchor` reads: in steps of the topmost hex holding it under the hex scale in
// force there, else in squares under the square scale in force there ([SCALE-11] to [SCALE-13]).
export function rulerReading(anchor: Point, objects: Objects, chamber: Scales): Reading {
  const scales = scalesIn(frameAt(anchor, objects), chamber);
  const hex = hexAt(anchor, objects);

  return hex ? hexReading(hex, scales.hex_scale) : squareReading(scales.square_scale);
}

// The frame `object` belongs to, directly or through its room or hex ([FRAME-3b]); null when it belongs to none.
export function frameOf(object: BoardObject | NewObject, objects: Objects): FrameObject | null {
  for (let at = objects.get(object.parent); at; at = objects.get(at.parent)) {
    if (at.kind === "frame") {
      return at;
    }
  }

  return null;
}

// How an object's size reads: a hex's in plain squares ([SCALE-19]), a frame's under its own square scale
// ([SCALE-18]), any other's under the square scale of the frame it belongs to ([SCALE-16]).
export function sizeReading(object: BoardObject | NewObject, objects: Objects, chamber: Scales): Reading {
  if (object.kind === "hex") {
    return PLAIN_SQUARES;
  }

  const frame = object.kind === "frame" ? object : frameOf(object, objects);

  return squareReading(scalesIn(frame, chamber).square_scale);
}

// How the size of a room or POI being drawn reads: under the square scale of the frame holding its box's centre
// ([SCALE-17]). A frame being drawn reads under the chamber's ([SCALE-18]), a hex in plain squares ([SCALE-19]).
export function drawnSizeReading(object: BoardObject | NewObject, objects: Objects, chamber: Scales): Reading {
  if (object.kind === "hex") {
    return PLAIN_SQUARES;
  }

  if (object.kind === "frame") {
    return squareReading(chamber.square_scale);
  }

  const frame = frameAt({ x: object.x + object.w / 2, y: object.y + object.h / 2 }, objects);

  return squareReading(scalesIn(frame, chamber).square_scale);
}
