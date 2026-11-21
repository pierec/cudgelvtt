// What the popover is titled with: the placing tool's kind, or what is selected ([UI-61]).

const KIND_NAMES: Record<string, string> = { room: "room", poi: "POI", line: "line", note: "note", image: "image" };

export interface InspectorTitle {
  mode: "placing" | "selected";
  subject: string;
}

function kindName(kind: string): string {
  return KIND_NAMES[kind] ?? kind;
}

export function inspectorTitle(toolKind: string | undefined, selectedKinds: readonly string[]): InspectorTitle {
  if (toolKind) {
    return { mode: "placing", subject: kindName(toolKind) };
  }

  const [first] = selectedKinds;
  if (selectedKinds.length === 1 && first) {
    return { mode: "selected", subject: kindName(first) };
  }

  const kinds = new Set(selectedKinds);
  const plural = kinds.size === 1 && first ? `${kindName(first)}s` : "objects";

  return { mode: "selected", subject: `${selectedKinds.length} ${plural}` };
}
