// The colors this browser committed through color inputs, per chamber ([UI-22], [UI-22c]).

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

const PASTEL_SET = new Set(PASTEL_COLORS);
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

// The swatches shown: committed colors first, pastels filling the remaining slots ([UI-47], [UI-47c]).
export function swatchColors(committed: readonly string[]): string[] {
  const swatches = [...committed];
  const seen = new Set(swatches.map((color) => color.toLowerCase()));

  for (const pastel of PASTEL_COLORS) {
    if (swatches.length >= RECENT_COLORS) {
      break;
    }

    if (!seen.has(pastel)) {
      swatches.push(pastel);
      seen.add(pastel);
    }
  }

  return swatches;
}

export function colorsKey(chamberPath: string): string {
  return `cudgelvtt.colors.${chamberPath}`;
}

export function loadColors(key: string): string[] {
  try {
    return parseColors(localStorage.getItem(key));
  } catch {
    return [];
  }
}

// Commits `color` to the colors kept under `key` and returns those kept; pastels are presets, never stored.
export function rememberColor(key: string, color: string): string[] {
  const committed = color.toLowerCase();

  if (PASTEL_SET.has(committed)) {
    return loadColors(key);
  }

  try {
    localStorage.setItem(key, JSON.stringify(withColor(loadColors(key), committed)));
  } catch {
    return [];
  }

  return loadColors(key);
}
