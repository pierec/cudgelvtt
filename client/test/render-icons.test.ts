import { describe, expect, it } from "vitest";

import { POI_ICONS } from "../src/domain/model";
import { iconOutline, placedIconOutline } from "../src/render/icons";

function reach(icon: (typeof POI_ICONS)[number]): number {
  const outline = iconOutline(icon);

  return "radius" in outline ? outline.radius : Math.max(...outline.polygon.map((vertex) => Math.hypot(vertex.x, vertex.y)));
}

describe("POI icon outlines", () => {
  it("keeps every icon inside the unit circle around its centre", () => {
    for (const icon of POI_ICONS) {
      expect(reach(icon), icon).toBeLessThanOrEqual(1);
    }
  });

  it("lets the star and the triangle reach the circle, past the compact shapes", () => {
    const compact = Math.max(reach("circle"), reach("square"));

    expect(reach("star")).toBeGreaterThan(compact);
    expect(reach("triangle")).toBeGreaterThan(compact);
  });

  it("places an outline around a center, `half` wide on each side", () => {
    expect(placedIconOutline("circle", { x: 10, y: 20 }, 5)).toEqual({ radius: 3.8 });
    expect(placedIconOutline("diamond", { x: 10, y: 20 }, 5)).toMatchObject({ polygon: [{ x: 10, y: 15.3 }, expect.anything(), expect.anything(), expect.anything()] });
  });
});
