// What the popover is titled with: the placing tool's kind, or what is selected ([UI-61]).

import { isFilledContainer } from "../domain/wire";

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
