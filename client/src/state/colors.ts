// The colors this browser committed through color inputs, per chamber ([UI-22], [UI-22c]).

export const RECENT_COLORS = 16;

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

// The colors after committing `color`: it moves to the front, compared ignoring case.
export function withColor(colors: readonly string[], color: string): string[] {
  const committed = color.toLowerCase();

  return [committed, ...colors.filter((other) => other !== committed)].slice(0, RECENT_COLORS);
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

// Commits `color` to the colors kept under `key` and returns those kept; without storage none are.
export function rememberColor(key: string, color: string): string[] {
  try {
    localStorage.setItem(key, JSON.stringify(withColor(loadColors(key), color)));
  } catch {
    return [];
  }

  return loadColors(key);
}
