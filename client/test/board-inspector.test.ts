import { describe, expect, it } from "vitest";

import { inspectorTitle } from "../src/board/inspector";

describe("inspector title", () => {
  it("names the placing tool's kind whatever is selected", () => {
    expect(inspectorTitle("poi", ["room", "room"])).toEqual({ mode: "placing", subject: "POI" });
  });

  it("names a lone selected object's kind", () => {
    expect(inspectorTitle(undefined, ["note"])).toEqual({ mode: "selected", subject: "note" });
  });

  it("counts several objects of one kind in its plural", () => {
    expect(inspectorTitle(undefined, ["poi", "poi", "poi"])).toEqual({ mode: "selected", subject: "3 POIs" });
  });

  it("counts objects of mixed kinds as objects", () => {
    expect(inspectorTitle(undefined, ["room", "line"])).toEqual({ mode: "selected", subject: "2 objects" });
  });
});
