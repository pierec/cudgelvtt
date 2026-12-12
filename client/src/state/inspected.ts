// What the popover edits, the placing tool's options or one selected object, behind one face.

import { isHexToolSize } from "../domain/hex";
import { orderedDecorations, withDecorations } from "../domain/lines";
import { changedProps, defaultStyleOf, hexToolGuide, placedSizeOf, shapePatch, withIcon } from "../domain/model";
import type { BoardObject, ObjectPatch, Props } from "../domain/wire";
import type { InspectedKind } from "../tools/tool";
import type { Edits } from "./edits";
import type { Interaction } from "./interaction.svelte";

export const NO_ICON = "none";

export type SizeField = "w" | "h" | "size";

export interface Inspected {
  // Whether these are a placing tool's options rather than an object's properties.
  readonly placing: boolean;
  readonly kind: BoardObject["kind"];
  // What the typed fields belong to: the tool's kind, or the object's id.
  readonly target: string;
  readonly fields: Record<string, unknown>;
  // The box as the size fields show it.
  readonly size: { w: number | ""; h: number | "" };
  // Changes a prop. An object is left alone when it already has the value.
  set(name: string, value: unknown): void;
  // Changes a size: whether `value` is one the target can take.
  resize(field: SizeField, value: number): boolean;
}

export function propText(inspected: Inspected, name: string): string {
  return String(inspected.fields[name] ?? "");
}

export function shownIcon(inspected: Inspected): string {
  return propText(inspected, "icon") || NO_ICON;
}

function isBoxSize(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function inspectedTool(interaction: Pick<Interaction, "toolStyle" | "setToolStyle">, kind: InspectedKind): Inspected {
  const fields: Record<string, unknown> = { ...defaultStyleOf(kind), ...interaction.toolStyle() };
  const set = (name: string, value: unknown): void => interaction.setToolStyle(kind, { [name]: value });

  return {
    placing: true,
    kind,
    target: kind,
    fields,
    size: kind === "room" || kind === "poi" ? placedSizeOf(kind, fields) : { w: "", h: "" },
    set,
    resize(field, value) {
      const valid = field === "size" ? isHexToolSize(value, hexToolGuide(fields).orientation) : isBoxSize(value);
      if (valid) {
        set(field, value);
      }

      return valid;
    },
  };
}

export function inspectedObject(edits: Pick<Edits, "patch">, object: BoardObject): Inspected {
  const inspected: Inspected = {
    placing: false,
    kind: object.kind,
    target: object.id,
    fields: (object.props ?? {}) as unknown as Record<string, unknown>,
    size: { w: object.w, h: object.h },
    set(name, value) {
      const patch = changeOf(inspected, object, name, value);
      if (patch) {
        edits.patch(object, patch);
      }
    },
    resize(field, value) {
      if (field === "size" || !isBoxSize(value)) {
        return false;
      }

      if (value !== object[field]) {
        edits.patch(object, { [field]: value });
      }

      return true;
    },
  };

  return inspected;
}

// The patch that gives `object` the prop's new value, or null when it already has it.
function changeOf(inspected: Inspected, object: BoardObject, name: string, value: unknown): ObjectPatch | null {
  switch (name) {
    case "shape":
      return value === propText(inspected, name) ? null : shapePatch(object, String(value));
    case "icon":
      return object.kind !== "poi" || value === shownIcon(inspected) ? null : { props: withIcon(object.props, value) };
    case "decorations":
      return object.kind !== "line" || sameDecorations(inspected.fields.decorations, value) ? null : { props: withDecorations(object.props, value) };
    case "color":
      return value === propText(inspected, name).toLowerCase() ? null : propPatch(object, name, value);
    default:
      return value === propText(inspected, name) ? null : propPatch(object, name, value);
  }
}

function propPatch(object: BoardObject, name: string, value: unknown): ObjectPatch {
  return { props: changedProps<Props>(object.props, { [name]: value }) };
}

function sameDecorations(a: unknown, b: unknown): boolean {
  return orderedDecorations(a).join() === orderedDecorations(b).join();
}
