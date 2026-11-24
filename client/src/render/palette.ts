// The renderer's own colors, read from the page's CSS custom properties.

export interface Palette {
  background: string;
  grid: string;
  outline: string;
  text: string;
  highlight: string;
  unconfirmed: string;
  withdrawn: string;
}

export const DEFAULT_PALETTE: Palette = {
  background: "#efe8d8",
  grid: "#171310",
  outline: "#171310",
  text: "#171310",
  highlight: "#d9a441",
  unconfirmed: "#b07d1e",
  withdrawn: "#a62b1f",
};

const PROPERTIES: Record<keyof Palette, string> = {
  background: "--paper",
  grid: "--ink",
  outline: "--ink",
  text: "--ink",
  highlight: "--flame",
  unconfirmed: "--wet-ink",
  withdrawn: "--blood",
};

// `read` returns a custom property's value, or "" when the page does not define it.
export function paletteOf(read: (property: string) => string): Palette {
  const entries = Object.entries(PROPERTIES).map(([role, property]) => {
    const value = read(property).trim();
    return [role, value || DEFAULT_PALETTE[role as keyof Palette]];
  });

  return Object.fromEntries(entries) as Palette;
}
