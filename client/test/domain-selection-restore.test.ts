import { describe, expect, it } from "vitest";

import { SelectionRestore } from "../src/domain/selection-restore";

describe("restoring the selection a placing action replaced", () => {
  it("returns what the action replaced when one of its adds is dropped", () => {
    const restore = new SelectionRestore();
    restore.placed(["a", "b"], ["old"]);

    expect(restore.dropped(["b"])).toEqual(["old"]);
    expect(restore.dropped(["a"])).toBeNull();
  });

  it("returns what the action replaced when its op was refused", () => {
    const restore = new SelectionRestore();
    restore.placed(["a"], ["old", "older"]);

    expect(restore.settled(["a"], false)).toEqual(["old", "older"]);
  });

  it("keeps the restore after its op applied", () => {
    const restore = new SelectionRestore();
    restore.placed(["a"], ["old"]);

    expect(restore.settled(["a"], true)).toBeNull();
    expect(restore.dropped(["a"])).toEqual(["old"]);
  });

  it("forgets adds whose op settled without restoring them again", () => {
    const restore = new SelectionRestore();
    restore.placed(["a"], ["old"]);

    restore.settled(["a"], false);

    expect(restore.dropped(["a"])).toBeNull();
  });

  it("supersedes the earlier action's restore when a newer one places", () => {
    const restore = new SelectionRestore();
    restore.placed(["a"], ["old"]);
    restore.placed(["b"], ["a"]);

    expect(restore.dropped(["a"])).toBeNull();
    expect(restore.dropped(["b"])).toEqual(["a"]);
  });

  it("supersedes every restore once the member selects", () => {
    const restore = new SelectionRestore();
    restore.placed(["a"], ["old"]);

    restore.memberChanged();

    expect(restore.settled(["a"], false)).toBeNull();
    expect(restore.dropped(["a"])).toBeNull();
  });

  it("restores an empty selection", () => {
    const restore = new SelectionRestore();
    restore.placed(["a"], []);

    expect(restore.settled(["a"], false)).toEqual([]);
  });

  it("ignores adds no action selected", () => {
    const restore = new SelectionRestore();
    restore.placed(["a"], ["old"]);

    expect(restore.settled(["other"], false)).toBeNull();
    expect(restore.dropped(["other"])).toBeNull();
  });
});
