import type { Tool } from "../state/board.svelte";

// Hairline glyphs on a 16-unit square, stroked in the current color.

export type Glyph = Tool | "keep tool" | "undo" | "redo";

const DOT = (x: number, y: number, r: number): string => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

export const GLYPHS: Record<Glyph, string> = {
  select: "M3.5 2v11l3-3 2.4 4.4 1.6-.8L8.1 9.2H12.5Z",
  pan: "M8 1.5v13M1.5 8h13M8 1.5 6 3.5M8 1.5l2 2M8 14.5l-2-2M8 14.5l2-2M1.5 8l2-2M1.5 8l2 2M14.5 8l-2-2M14.5 8l-2 2",
  room: "M9.5 13.5h4v-11h-11v11h4",
  shape: `${DOT(5.5, 6, 3.5)}M11 6.5l3.5 7h-7Z`,
  line: `M3 11.8V8h10V4.2${DOT(3, 13, 1.2)}${DOT(13, 3, 1.2)}`,
  note: "M3 2.5h7.5L13 5v8.5H3ZM10.5 2.5V5H13M5 8h6M5 10.5h6",
  feature: `M8 2l5 6-5 6-5-6Z${DOT(8, 8, 0.8)}`,
  image: `M2 3h12v10H2ZM2 11l4-4 3 3 2-2 3 3${DOT(11.2, 5.5, 1)}`,
  paintbrush: "M14 2 9 7M8 6l2 2M8 6c-2 0-3.5 1.5-3.5 3.5S3.5 13 2 13.5c3.5.5 8-.5 8-5.5",
  "keep tool": "M5.5 2h5M6.5 2v4L4 9h8L9.5 6V2M8 9v5.5",
  undo: "M5.5 4 2.5 7l3 3M2.5 7H10a3.5 3.5 0 0 1 0 7H7",
  redo: "M10.5 4l3 3-3 3M13.5 7H6a3.5 3.5 0 0 0 0 7h3",
};
