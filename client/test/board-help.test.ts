import { describe, expect, it } from "vitest";

import { SHORTCUT_HELP } from "../src/board/keys";

describe("the help's shortcuts", () => {
  it("lists the tool keys, then every other shortcut, in order", () => {
    expect(SHORTCUT_HELP.map((row) => [row.keys.join(" "), row.does])).toEqual([
      ["1", "pan tool"],
      ["2", "select tool"],
      ["3", "room tool"],
      ["4", "hex tool"],
      ["Q", "POI tool"],
      ["W", "note tool"],
      ["E", "line tool"],
      ["R", "frame tool"],
      ["A", "beckon tool"],
      ["Z", "ruler tool"],
      ["X", "snap to grid"],
      ["Space-drag middle-drag right-drag", "pan the view"],
      ["wheel", "zoom"],
      ["Delete Backspace", "delete the selection"],
      ["Shift", "hold to keep the tool after placing or selecting"],
      ["Enter", "finish the polygon being drawn"],
      ["Esc", "abandon the polygon being drawn"],
      ["Esc", "cancel the ruler measurement"],
      ["Enter", "open the note page"],
      ["Esc", "finish editing the note"],
      ["Esc", "clear the selection"],
      ["Ctrl/Cmd+Z", "undo"],
      ["Ctrl/Cmd+Shift+Z", "redo"],
      ["Ctrl/Cmd+C", "copy the selection"],
      ["Ctrl/Cmd+V", "paste at the pointer"],
      ["Ctrl/Cmd+D", "duplicate"],
    ]);
  });
});
