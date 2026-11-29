// The colors this browser committed through color inputs, per chamber ([UI-22], [UI-22c]), kept apart for lines and
// for rooms and POIs ([UI-22e]).

import type { Storage } from "./ports";

export const RECENT_COLORS = 16;

// Preset swatches shown in every chamber and never stored ([UI-47], [UI-22c], [UI-47d]).
export const PASTEL_COLORS: readonly string[] = [
  "#f3cdcd",
  "#edbbbb",
  "#e7acac",
  "#e09e9e",
  "#cdddf3",
  "#bbcfed",
  "#acc5e7",
  "#9ebae0",
  "#f3edcd",
  "#ede4bb",
  "#e7ddac",
  "#e0d59e",
  "#e4cdf3",
  "#d8bbed",
  "#ceace7",
  "#c59ee0",
];

// Preset swatches of a line, shown in every chamber and never stored ([UI-47e], [UI-22c], [UI-47d]).
export const LINE_INKS: readonly string[] = [
  "#171310",
  "#2e2822",
  "#6b5b45",
  "#8a7a63",
  "#5e2219",
  "#8c3a2e",
  "#a8553f",
  "#a87a2c",
  "#26323d",
  "#3d5a80",
  "#4f6470",
  "#6f8796",
  "#3b4a28",
  "#5b6b3e",
  "#7a8a55",
  "#5e4a6e",
];

// Lines and frames keep their committed colors apart from rooms and POIs, whose colors are fills ([UI-22e]).
export type ColorGroup = "fill" | "line";

export function colorGroupOf(kind: string): ColorGroup {
  return kind === "line" || kind === "frame" ? "line" : "fill";
}

export function presetsOf(group: ColorGroup): readonly string[] {
  return group === "line" ? LINE_INKS : PASTEL_COLORS;
}
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR.test(value);
}

// The remembered colors from what storage holds: valid colors only, lowercased, distinct, at most RECENT_COLORS.
export function parseColors(stored: string | null): string[] {
  try {
    const colors: unknown = JSON.parse(stored ?? "null");
    const valid = Array.isArray(colors) ? colors.filter(isHexColor).map((color) => color.toLowerCase()) : [];

    return [...new Set(valid)].slice(0, RECENT_COLORS);
  } catch {
    return [];
  }
}

// A color already shown keeps its place; an absent one goes first and drops the last ([UI-47b], [UI-47c]).
export function withColor(colors: readonly string[], color: string): string[] {
  const committed = color.toLowerCase();

  if (colors.some((other) => other.toLowerCase() === committed)) {
    return [...colors];
  }

  return [committed, ...colors].slice(0, RECENT_COLORS);
}

// The swatches shown: committed colors first, the presets filling the remaining slots ([UI-47], [UI-47c], [UI-47e]).
export function swatchColors(committed: readonly string[], presets: readonly string[] = PASTEL_COLORS): string[] {
  const swatches = [...committed];
  const seen = new Set(swatches.map((color) => color.toLowerCase()));

  for (const preset of presets) {
    if (swatches.length >= RECENT_COLORS) {
      break;
    }

    if (!seen.has(preset)) {
      swatches.push(preset);
      seen.add(preset);
    }
  }

  return swatches;
}

export function colorsKey(chamberPath: string, group: ColorGroup = "fill"): string {
  return group === "line" ? `cudgelvtt.line-colors.${chamberPath}` : `cudgelvtt.colors.${chamberPath}`;
}

export function loadColors(storage: Storage, key: string): string[] {
  return parseColors(storage.get(key));
}

// Commits `color` to the colors kept under `key` and returns those kept. A color already in the swatch row as shown,
// preset or not, keeps its place and stores nothing ([UI-22c], [UI-47b]); any other goes first ([UI-47c]).
export function rememberColor(storage: Storage, key: string, color: string, presets: readonly string[] = PASTEL_COLORS): string[] {
  const committed = color.toLowerCase();
  const kept = loadColors(storage, key);

  if (swatchColors(kept, presets).includes(committed)) {
    return kept;
  }

  if (!storage.set(key, JSON.stringify(withColor(kept, committed)))) {
    return [];
  }

  return loadColors(storage, key);
}
