// A fake `ToolContext` for the tools' tests: a board of the given objects laid out at 100%, with the previews the test
// shows over it, and every command the tools give recorded in order. A placeholder dragged before issue is shown where
// the drag has it until the drag ends, as the image adds would show it.

import { SQUARE_GUIDE } from "../src/domain/geometry";
import type { Objects } from "../src/domain/geometry";
import type { ImagePlacement } from "../src/domain/image-add";
import { createPreview, previewedObjects } from "../src/domain/model";
import type { Preview, Style } from "../src/domain/model";
import { NO_SCALES } from "../src/domain/scale";
import type { Scales } from "../src/domain/scale";
import { createView, viewScale } from "../src/domain/view";
import type { View } from "../src/domain/view";
import type { BeckonTarget, BoardObject, NewObject, Point } from "../src/domain/wire";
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
  scales?: Scales;
}

export type Command =
  | { name: "select"; ids: readonly string[] }
  | { name: "beckon"; target: BeckonTarget }
  | { name: "dragImageAdd"; id: string; object: NewObject | null }
  | { name: "refuseImageAttach" };

export function fakeContext(objects: readonly BoardObject[], { selection = [], grid = 0, style = {}, scales = NO_SCALES }: FakeContextOptions = {}) {
  const committed = objectsOf(...objects);
  const previews: Preview[] = [];
  const commands: Command[] = [];
  let selected = [...selection];
  let view: View = createView();
  const imageAdds = new Map<string, Preview>();
  const placeholders = new Map<string, NewObject>();
  const markers = new Map<string, MarkerLook>();

  const shown = (): Objects => previewedObjects(committed, previews);
  const renderList = (): RenderItem[] => layout(shown(), textMeasure, viewScale(view), (id) => markers.get(id));

  function holdImageAdd(placeholder: NewObject): Preview {
    const preview = createPreview();
    preview.adds.set(placeholder.id, placeholder);
    placeholders.set(placeholder.id, placeholder);
    previews.push(preview);
    imageAdds.set(placeholder.id, preview);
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
    scales,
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
    beckon: (target) => void commands.push({ name: "beckon", target }),
    changeView(change) {
      const changed = { ...view };
      change(changed);
      view = changed;
    },
    isImageAdd: (id) => imageAdds.has(id),
    dragImageAdd(id, object) {
      imageAdds.get(id)?.adds.set(id, object ?? placeholders.get(id)!);
      commands.push({ name: "dragImageAdd", id, object });
    },
    refuseImageAttach: () => void commands.push({ name: "refuseImageAttach" }),
    boardWithout: (preview) =>
      previewedObjects(
        committed,
        previews.filter((each) => each !== preview),
      ),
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
    // `box`, as its size arriving would, shown at `dragged` while a drag of it is under way.
    holdImageMarker(marker: NewObject, placement: ImagePlacement) {
      const preview = holdImageAdd(marker);
      markers.set(marker.id, { placement, pulsing: false });

      return {
        read(box: NewObject, dragged: NewObject = box) {
          markers.delete(box.id);
          placeholders.set(box.id, box);
          preview.adds.set(box.id, dragged);
        },
      };
    },
  };
}

export const at = (x: number, y: number): { world: Point; client: Point } => ({ world: { x, y }, client: { x: x * 4, y: y * 4 } });

export const NO_MODIFIERS = { shift: false, space: false };
export const SHIFT = { shift: true, space: false };
