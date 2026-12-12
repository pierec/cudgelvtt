import { beforeEach, describe, expect, it } from "vitest";

import { ChamberNameEdit } from "../src/state/chamber-name-edit";

describe("chamber name edit", () => {
  let paused: boolean;
  let sent: string[];
  let edit: ChamberNameEdit;

  beforeEach(() => {
    paused = false;
    sent = [];
    edit = new ChamberNameEdit({
      meta: { name: "The Ashen Vault", skull: false },
      submitMeta: ({ name }) => {
        if (!paused) sent.push(name!);
        return !paused;
      },
    });
  });

  it("sends a changed name, trimmed", () => {
    expect(edit.changed("  The Sunken Crypt ")).toBeNull();
    expect(sent).toEqual(["The Sunken Crypt"]);
  });

  it.each(["", "   ", "The Ashen Vault", "x".repeat(121)])("snaps back %j to the committed name", (typed) => {
    expect(edit.changed(typed)).toBe("The Ashen Vault");
    expect(sent).toEqual([]);
  });

  it("keeps a refused name and sends it when the field is next left unchanged", () => {
    paused = true;
    edit.changed("The Sunken Crypt");

    expect(edit.keeps()).toBe(true);

    paused = false;
    edit.focused();
    edit.left("The Sunken Crypt");

    expect(sent).toEqual(["The Sunken Crypt"]);
    expect(edit.keeps()).toBe(false);
  });

  it("does not send a refused name again on the leave that changed it", () => {
    paused = true;
    edit.focused();
    edit.changed("The Sunken Crypt");
    paused = false;
    edit.left("The Sunken Crypt");

    expect(sent).toEqual([]);
  });

  it("drops a kept name on revert", () => {
    paused = true;
    edit.changed("The Sunken Crypt");

    expect(edit.revert()).toBe("The Ashen Vault");
    expect(edit.keeps()).toBe(false);
  });
});
