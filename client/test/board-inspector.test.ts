import { describe, expect, it } from "vitest";

import { inspectorTitle, showsRow, showsSize } from "../src/board/inspector";
import type { Inspected } from "../src/state/inspected";

describe("inspector title", () => {
  it("names a placing frame tool and puts it atop", () => {
    expect(inspectorTitle("frame", [])).toEqual({ mode: "placing", subject: "frame", layer: "atop" });
  });

  it("names the placing tool's kind whatever is selected", () => {
    expect(inspectorTitle("poi", ["room", "room"])).toEqual({ mode: "placing", subject: "POI", layer: "atop" });
  });

  it("names a lone selected object's kind", () => {
    expect(inspectorTitle(undefined, ["note"])).toEqual({ mode: "selected", subject: "note", layer: "atop" });
  });

  it("counts several objects of one kind in its plural", () => {
    expect(inspectorTitle(undefined, ["poi", "poi", "poi"])).toEqual({ mode: "selected", subject: "3 POIs", layer: "atop" });
  });

  it("counts objects of mixed kinds as objects", () => {
    expect(inspectorTitle(undefined, ["room", "line"])).toEqual({ mode: "selected", subject: "2 objects", layer: undefined });
  });

  it("puts the placing room tool beneath", () => {
    expect(inspectorTitle("room", ["poi"]).layer).toBe("beneath");
  });

  it("puts rooms beneath", () => {
    expect(inspectorTitle(undefined, ["room"]).layer).toBe("beneath");
    expect(inspectorTitle(undefined, ["room", "room"]).layer).toBe("beneath");
  });

  it("puts lines, images and notes atop", () => {
    expect(inspectorTitle(undefined, ["line", "image", "note"]).layer).toBe("atop");
  });

  it("names no layer for a selection spanning both", () => {
    expect(inspectorTitle(undefined, ["room", "poi"]).layer).toBeUndefined();
  });
});

const inspecting = (kind: Inspected["kind"], placing = false, fields: Record<string, unknown> = {}): Inspected => ({
  placing,
  kind,
  target: kind,
  fields,
  size: { w: "", h: "", size: "" },
  unit: "sq",
  hexStep: null,
  scales: null,
  set: () => {},
  resize: () => true,
});

describe("inspector rows", () => {
  it("shows none with nothing inspected", () => {
    expect(showsRow("color", undefined)).toBe(false);
    expect(showsSize(undefined)).toBe(false);
  });

  it("shows a row for the kinds that have it", () => {
    expect(showsRow("decorations", inspecting("line"))).toBe(true);
    expect(showsRow("decorations", inspecting("frame"))).toBe(false);
    expect(showsRow("color", inspecting("image"))).toBe(false);
  });

  it("shows the label of an object only", () => {
    expect(showsRow("label", inspecting("room"))).toBe(true);
    expect(showsRow("label", inspecting("room", true))).toBe(false);
  });

  it("shows a size for a box, placed or selected", () => {
    expect(showsSize(inspecting("poi", false, { shape: "poly" }))).toBe(true);
    expect(showsSize(inspecting("poi", false, { shape: "point" }))).toBe(false);
    expect(showsSize(inspecting("poi", true, { shape: "poly" }))).toBe(false);
    expect(showsSize(inspecting("room", true, { shape: "rect" }))).toBe(true);
    expect(showsSize(inspecting("line", false, { shape: "rect" }))).toBe(false);
  });
});
