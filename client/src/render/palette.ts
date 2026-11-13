// The renderer's own colors, read from the page's CSS custom properties.

export interface Palette {
  background: string;
  grid: string;
  outline: string;
  text: string;
  plate: string;
}

export const DEFAULT_PALETTE: Palette = {
  background: "#0c0908",
  grid: "#9a8f80",
  outline: "#9a8f80",
  text: "#171310",
  plate: "#e6dcc8",
};

const PROPERTIES: Record<keyof Palette, string> = {
  background: "--void",
  grid: "--ash",
  outline: "--ash",
  text: "--ink",
  plate: "--bone",
};

// `read` returns a custom property's value, or "" when the page does not define it.
export function paletteOf(read: (property: string) => string): Palette {
  const entries = Object.entries(PROPERTIES).map(([role, property]) => {
    const value = read(property).trim();
    return [role, value || DEFAULT_PALETTE[role as keyof Palette]];
  });

  return Object.fromEntries(entries) as Palette;
}
