// A fake `ToolContext` for the tools' tests: a board of the given objects laid out at 100%, with the previews the test
// shows over it, and every command the tools give recorded in order.

import type { Clipping } from "../src/domain/clipboard";
import { SQUARE_GUIDE } from "../src/domain/geometry";
import type { Objects } from "../src/domain/geometry";
import type { ImagePlacement } from "../src/domain/image-add";
import { createPreview, previewedObjects } from "../src/domain/model";
import type { Preview, Style } from "../src/domain/model";
import { createView, viewScale } from "../src/domain/view";
import type { View } from "../src/domain/view";
import type { BeckonTarget, BoardObject, NewObject, ObjectOpDraft, Point } from "../src/domain/wire";
import { layout } from "../src/render/layout";
import type { MarkerLook, RenderItem } from "../src/render/layout";
import { POINT_DOT_RADIUS } from "../src/render/style";
import type { ToolContext } from "../src/tools/context";
import { objectsOf } from "./domain-fixtures";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

export interface FakeContextOptions {
  selection?: readonly string[];
  grid?: number;
  style?: Style;
}

export type Command =
  | { name: "select"; ids: readonly string[] }
  | { name: "toggle"; id: string }
  | { name: "beckon"; target: BeckonTarget }
  | { name: "submit"; ops: readonly ObjectOpDraft[] }
  | { name: "paste"; clipping: Clipping; at: Point }
  | { name: "moveImageAdd"; id: string; object: NewObject }
  | { name: "requestNote"; id: string; caret?: number }
  | { name: "toolDone" };

export function fakeContext(objects: readonly BoardObject[], { selection = [], grid = 0, style = {} }: FakeContextOptions = {}) {
  const committed = objectsOf(...objects);
  const previews: Preview[] = [];
  const commands: Command[] = [];
  let selected = [...selection];
  let view: View = createView();
  const imageAdds = new Set<string>();
  const markers = new Map<string, MarkerLook>();

  const shown = (): Objects => previewedObjects(committed, previews);
  const renderList = (): RenderItem[] => layout(shown(), textMeasure, viewScale(view), (id) => markers.get(id));

  function holdImageAdd(placeholder: NewObject): Preview {
    const preview = createPreview();
    preview.adds.set(placeholder.id, placeholder);
    previews.push(preview);
    imageAdds.add(placeholder.id);
    selected = [placeholder.id];

    return preview;
  }

  const ctx: ToolContext = {
    get shown() {
      return shown();
    },
    get committed() {
      return committed;
    },
    get renderList() {
      return renderList();
    },
    get selection() {
      return selected;
    },
    entryOf: (id) => renderList().find((entry) => entry.id === id),
    get view() {
      return view;
    },
    toolStyle: () => style,
    grid: () => grid,
    guide: () => SQUARE_GUIDE,
    reach: (pixels) => pixels / viewScale(view),
    dotRadius: () => POINT_DOT_RADIUS / viewScale(view),
    select(ids) {
      selected = [...ids];
      commands.push({ name: "select", ids: [...ids] });
    },
    toggle(id) {
      selected = selected.includes(id) ? selected.filter((each) => each !== id) : [...selected, id];
      commands.push({ name: "toggle", id });
    },
    beckon: (target) => void commands.push({ name: "beckon", target }),
    changeView(change) {
      const changed = { ...view };
      change(changed);
      view = changed;
    },
    submit: (ops) => void commands.push({ name: "submit", ops }),
    paste: (clipping, at) => void commands.push({ name: "paste", clipping, at }),
    isImageAdd: (id) => imageAdds.has(id),
    moveImageAdd: (id, object) => void commands.push({ name: "moveImageAdd", id, object }),
    boardWithout: (preview) =>
      previewedObjects(
        committed,
        previews.filter((each) => each !== preview),
      ),
    requestNote: (id, caret) => void commands.push({ name: "requestNote", id, caret }),
    toolDone: () => void commands.push({ name: "toolDone" }),
  };

  return {
    ctx,
    commands,
    view: () => view,
    receive: (object: BoardObject) => void committed.set(object.id, object),
    // Shows `preview` over the board, as the board shows a gesture's.
    show: (preview: Preview) => void previews.push(preview),
    // Shows `placeholder` as an image still uploading, selected.
    holdImageAdd: (placeholder: NewObject): void => void holdImageAdd(placeholder),
    // Shows `marker` as the drop-point marker of an image whose size is still unread, selected; `read` turns it into
    // `box`, as its size arriving would.
    holdImageMarker(marker: NewObject, placement: ImagePlacement) {
      const preview = holdImageAdd(marker);
      markers.set(marker.id, { placement, pulsing: false });

      return {
        read(box: NewObject) {
          markers.delete(box.id);
          preview.adds.set(box.id, box);
        },
      };
    },
    submitted: (): ObjectOpDraft[][] => commands.flatMap((command) => (command.name === "submit" ? [[...command.ops]] : [])),
  };
}

export const at = (x: number, y: number): { world: Point; client: Point } => ({ world: { x, y }, client: { x: x * 4, y: y * 4 } });

export const NO_MODIFIERS = { shift: false, space: false };
export const SHIFT = { shift: true, space: false };
