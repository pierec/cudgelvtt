// What the popover is titled with, the placing tool's kind or what is selected ([UI-61]), and which of its rows show.

import { isFilledContainer } from "../domain/wire";
import { propText } from "../state/inspected";
import type { Inspected } from "../state/inspected";

const KIND_NAMES: Record<string, string> = { room: "room", poi: "POI", line: "line", note: "note", image: "image", frame: "frame" };

export type Layer = "beneath" | "atop";

export interface InspectorTitle {
  mode: "placing" | "selected";
  subject: string;
  layer?: Layer;
}

// Rooms are the backdrop: they render beneath every other object whatever its z ([ROOM-8b]).
export function layerOf(kind: string): Layer {
  return isFilledContainer(kind) ? "beneath" : "atop";
}

export const LAYER_TOOLTIPS: Record<Layer, string> = {
  beneath: "drawn beneath every POI, note, line, image and frame",
  atop: "drawn atop every room and hex",
};

function kindName(kind: string): string {
  return KIND_NAMES[kind] ?? kind;
}

function sharedLayer(kinds: readonly string[]): Layer | undefined {
  const layers = new Set(kinds.map(layerOf));

  return layers.size === 1 ? layers.values().next().value : undefined;
}

export function inspectorTitle(toolKind: string | undefined, selectedKinds: readonly string[]): InspectorTitle {
  if (toolKind) {
    return { mode: "placing", subject: kindName(toolKind), layer: layerOf(toolKind) };
  }

  const [first] = selectedKinds;
  if (selectedKinds.length === 1 && first) {
    return { mode: "selected", subject: kindName(first), layer: layerOf(first) };
  }

  const kinds = new Set(selectedKinds);
  const plural = kinds.size === 1 && first ? `${kindName(first)}s` : "objects";

  return { mode: "selected", subject: `${selectedKinds.length} ${plural}`, layer: sharedLayer(selectedKinds) };
}

export type Row = "shape" | "icon" | "color" | "weight" | "dash" | "decorations" | "label";

const ROW_KINDS: Record<Row, readonly string[]> = {
  shape: ["room", "poi"],
  icon: ["poi"],
  color: ["room", "hex", "poi", "line", "frame"],
  weight: ["line", "frame"],
  dash: ["line", "frame"],
  decorations: ["line"],
  label: ["room", "hex", "poi", "line", "image", "frame"],
};

// Rows only an object has, never a placing tool.
const OBJECT_ROWS: readonly Row[] = ["label"];

export function showsRow(row: Row, inspected: Inspected | undefined): boolean {
  return inspected !== undefined && !(inspected.placing && OBJECT_ROWS.includes(row)) && ROW_KINDS[row].includes(inspected.kind);
}

// A room or POI has a size, except a `point` POI ([UI-2b]); its tool shows one while the shape placed has a box
// ([UI-33b], [UI-33g]).
export function showsSize(inspected: Inspected | undefined): boolean {
  if (!inspected || !["room", "poi"].includes(inspected.kind)) {
    return false;
  }

  const shape = propText(inspected, "shape");

  return inspected.placing ? shape === "rect" || shape === "ellipse" : shape !== "point";
}
