// What the popover edits, the placing tool's options or one selected object, behind one face.

import { hexGuideOf, hexSize, isHexToolSize } from "../domain/hex";
import { orderedDecorations, withDecorations } from "../domain/lines";
import { changedProps, defaultStyleOf, hexToolGuide, placedSizeOf, shapePatch, withIcon } from "../domain/model";
import { amountText, ownScales, PLAIN_SQUARES, readingUnit, sameScale, squareReading, stepLine, typedLength, withFrameScales } from "../domain/scale";
import type { Reading, Scales, StepLine } from "../domain/scale";
import type { BoardObject, HexObject, ObjectPatch, Props } from "../domain/wire";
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
  // The amounts the size fields show, and the unit they read in beside them ([SCALE-21]).
  readonly size: Record<SizeField, string>;
  readonly unit: string;
  // What one hex step is worth, under the hex tool's size ([SCALE-24]).
  readonly hexStep: StepLine | null;
  // The scales a selected frame sets itself ([SCALE-34]); null for anything else.
  readonly scales: Scales | null;
  // Changes a prop, or with `scales` a frame's scales as `withFrameScales` does. An object is left alone when it
  // already has the value.
  set(name: string, value: unknown): void;
  // Changes a size to the world length a typed amount stands for: whether the target can take it.
  resize(field: SizeField, typed: number): boolean;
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

function shownSizes(sizes: Partial<Record<SizeField, number>>, reading: Reading): Record<SizeField, string> {
  const shown = (world: number | undefined): string => (world === undefined ? "" : amountText(world, reading));

  return { w: shown(sizes.w), h: shown(sizes.h), size: shown(sizes.size) };
}

// A placing tool's sizes read under the chamber's square scale, the hex tool's in plain squares ([SCALE-20]).
export function inspectedTool(interaction: Pick<Interaction, "toolStyle" | "setToolStyle">, kind: InspectedKind, chamber: Scales): Inspected {
  const fields: Record<string, unknown> = { ...defaultStyleOf(kind), ...interaction.toolStyle() };
  const set = (name: string, value: unknown): void => interaction.setToolStyle(kind, { [name]: value });
  const hex = kind === "hex" ? hexToolGuide(fields) : null;
  const sizes: Partial<Record<SizeField, number>> = hex ? { size: hex.size } : kind === "room" || kind === "poi" ? placedSizeOf(kind, fields) : {};
  const reading = hex ? PLAIN_SQUARES : squareReading(chamber.square_scale);

  return {
    placing: true,
    kind,
    target: kind,
    fields,
    size: shownSizes(sizes, reading),
    unit: readingUnit(reading),
    hexStep: hex ? stepLine("hex", chamber.hex_scale) : null,
    scales: null,
    set,
    resize(field, typed) {
      const world = typedLength(typed, sizes[field], reading);
      const valid = field === "size" ? isHexToolSize(world, hexToolGuide(fields).orientation) : isBoxSize(world);
      if (valid) {
        set(field, world);
      }

      return valid;
    },
  };
}

// An object's sizes read as `reading` says ([SCALE-16]): a box's `w` and `h`, or a hex's one tip-to-tip `size`.
export function inspectedObject(edits: Pick<Edits, "patch">, object: BoardObject, reading: Reading): Inspected {
  const inspected: Inspected = {
    placing: false,
    kind: object.kind,
    target: object.id,
    fields: (object.props ?? {}) as unknown as Record<string, unknown>,
    size: shownSizes(object.kind === "hex" ? { size: hexGuideOf(object).size } : { w: object.w, h: object.h }, reading),
    unit: readingUnit(reading),
    hexStep: null,
    scales: object.kind === "frame" ? ownScales(object) : null,
    set(name, value) {
      const patch = changeOf(inspected, object, name, value);
      if (patch) {
        edits.patch(object, patch);
      }
    },
    resize(field, typed) {
      if (field === "size") {
        return object.kind === "hex" && resizeHex(edits, object, typed, reading);
      }

      const world = typedLength(typed, object[field], reading);
      if (!isBoxSize(world)) {
        return false;
      }

      if (world !== object[field]) {
        edits.patch(object, { [field]: world });
      }

      return true;
    },
  };

  return inspected;
}

// Gives `hex` the typed tip-to-tip size, its box's top-left corner kept ([HEX-12]): whether it can take it.
function resizeHex(edits: Pick<Edits, "patch">, hex: HexObject, typed: number, reading: Reading): boolean {
  const { orientation, size } = hexGuideOf(hex);
  const world = typedLength(typed, size, reading);
  if (!isHexToolSize(world, orientation)) {
    return false;
  }

  if (world !== size) {
    edits.patch(hex, hexSize(orientation, world));
  }

  return true;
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
    case "scales":
      return object.kind !== "frame" || sameScales(ownScales(object), value as Partial<Scales>) ? null : { props: withFrameScales(object.props, value as Partial<Scales>) };
    default:
      return value === propText(inspected, name) ? null : propPatch(object, name, value);
  }
}

function propPatch(object: BoardObject, name: string, value: unknown): ObjectPatch {
  return { props: changedProps<Props>(object.props, { [name]: value }) };
}

function sameScales(own: Scales, change: Partial<Scales>): boolean {
  return (change.square_scale === undefined || sameScale(own.square_scale, change.square_scale)) && (change.hex_scale === undefined || sameScale(own.hex_scale, change.hex_scale));
}

function sameDecorations(a: unknown, b: unknown): boolean {
  return orderedDecorations(a).join() === orderedDecorations(b).join();
}
