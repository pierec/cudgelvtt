import { describe, expect, it } from "vitest";

import { beckonSubject, centreViewOn, litTarget, ownBeckonText, pointTarget, receivedBeckonText } from "../src/domain/beckon";
import { PX_PER_UNIT } from "../src/domain/view";
import type { View } from "../src/domain/view";
import type { ImageObject } from "../src/domain/wire";
import { line, note, objectsOf, poi, room } from "./domain-fixtures";

const image: ImageObject = { id: "i", kind: "image", parent: "", x: 0, y: 0, w: 4, h: 4, rot: 0, z: 1, props: { file: "a.png", natural_w: 4, natural_h: 4, label: "" } };

describe("a beckon's subject", () => {
  const subjectOf = (label: string): string => beckonSubject({ id: "r", x: 0, y: 0, w: 1, h: 1 }, objectsOf(room("r", 0, 0, 1, 1, {}, { label })));

  it("names a point a spot", () => {
    expect(beckonSubject(pointTarget({ x: 1, y: 2 }), objectsOf())).toBe("a spot");
  });

  it("names an object by its trimmed label", () => {
    expect(subjectOf("Well")).toBe("the Well");
    expect(subjectOf("  Well  ")).toBe("the Well");
  });

  it("names an object by the first readable line of its label", () => {
    expect(subjectOf("## King's **Road**\n---\n3w")).toBe("the King's Road");
    expect(subjectOf("---\n\n# Vestry")).toBe("the Vestry");
    expect(subjectOf("\\# 1")).toBe("the # 1");
    expect(subjectOf("---\n \n----")).toBe("the room");
  });

  it("keeps a label that starts with the article, in any case", () => {
    expect(subjectOf("The Drowned Hall")).toBe("The Drowned Hall");
    expect(subjectOf("the cellar")).toBe("the cellar");
    expect(subjectOf("THE Gate")).toBe("THE Gate");
    expect(subjectOf("Theatre")).toBe("the Theatre");
  });

  it("names an unlabelled object by its kind", () => {
    const objects = objectsOf(room("r", 0, 0, 1, 1), poi("p", 0, 0), line("l", 0, 0, []), note("n", 0, 0), image);
    const subjects = ["r", "p", "l", "n", "i", "x"].map((id) => beckonSubject({ id, x: 0, y: 0, w: 0, h: 0 }, objects));

    expect(subjects).toEqual(["the room", "the POI", "the line", "the note", "the image", "a spot"]);
    expect(subjectOf("   ")).toBe("the room");
  });

  it("reads as the received notice and the actor's confirmation", () => {
    expect(receivedBeckonText("Alice", "the Well")).toBe("Alice beckons to the Well");
    expect(ownBeckonText("a spot")).toBe("You beckon to a spot");
  });
});

describe("a beckon's lit target", () => {
  it("is the sent target when its id is on the board, and a point anyway", () => {
    const objects = objectsOf(room("r", 0, 0, 1, 1));

    expect(litTarget({ id: "r", x: 5, y: 6, w: 7, h: 8 }, objects)).toEqual({ id: "r", x: 5, y: 6, w: 7, h: 8 });
    expect(litTarget({ x: 5, y: 6, w: 0, h: 0 }, objects)).toEqual({ x: 5, y: 6, w: 0, h: 0 });
  });

  it("is a point at the sent box's centre when its id is not on the board", () => {
    expect(litTarget({ id: "ghost", x: 100, y: 100, w: 40, h: 20 }, objectsOf())).toEqual({ x: 120, y: 110, w: 0, h: 0 });
  });
});

describe("following a beckon", () => {
  it("centres the sent box on the canvas at the same zoom", () => {
    const zoom = 1.7;
    const view: View = { x: -30, y: 12, zoom };

    centreViewOn(view, { id: "g", x: 380, y: 290, w: 40, h: 20 }, 800, 600);

    const scale = zoom * PX_PER_UNIT;
    expect(view.zoom).toBe(zoom);
    expect(400 * scale + view.x).toBeCloseTo(400);
    expect(300 * scale + view.y).toBeCloseTo(300);
  });
});
