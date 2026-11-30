// The WCAG contrast between two colors, as the board judges whether ink reads on a fill.

const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const LUMINANCE_WEIGHTS = [0.2126, 0.7152, 0.0722] as const;
const LUMINANCE_OFFSET = 0.05;

// The relative luminance of a `#rgb` or `#rrggbb` color, from 0 for black to 1 for white; undefined for anything else.
export function relativeLuminance(color: string): number | undefined {
  const match = HEX_COLOR.exec(color.trim());
  if (!match) {
    return undefined;
  }

  const digits = match[1]!.length === 3 ? [...match[1]!].map((digit) => digit + digit) : match[1]!.match(/../g)!;

  return digits.reduce((sum, pair, index) => sum + LUMINANCE_WEIGHTS[index]! * linear(parseInt(pair, 16) / 255), 0);
}

// The contrast ratio of two colors, from 1 for the same luminance to 21 for black on white; undefined unless both
// are hex colors.
export function contrastRatio(one: string, other: string): number | undefined {
  const a = relativeLuminance(one);
  const b = relativeLuminance(other);
  if (a === undefined || b === undefined) {
    return undefined;
  }

  return (Math.max(a, b) + LUMINANCE_OFFSET) / (Math.min(a, b) + LUMINANCE_OFFSET);
}

function linear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}
