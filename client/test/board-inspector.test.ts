import { describe, expect, it } from "vitest";

import { inspectorTitle } from "../src/board/inspector";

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
