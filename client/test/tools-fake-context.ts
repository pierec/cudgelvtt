// A fake `ToolContext` for the tools' tests: a board of the given objects laid out at 100%, with the previews the test
// shows over it, and every command the tools give recorded in order.

import type { Clipping } from "../src/domain/clipboard";
import type { ImageSize } from "../src/domain/image-add";
import type { Objects } from "../src/domain/geometry";
import { createPreview, previewedObjects } from "../src/domain/model";
import type { Preview, Style } from "../src/domain/model";
import type { AddingAction } from "../src/domain/selection-restore";
import type { Upload } from "../src/domain/sync";
import { createView, viewScale } from "../src/domain/view";
import type { View } from "../src/domain/view";
import type { BeckonTarget, BoardObject, NewObject, ObjectOpDraft, Point } from "../src/domain/wire";
import { layout } from "../src/render/layout";
import type { RenderItem } from "../src/render/layout";
import { POINT_DOT_RADIUS } from "../src/render/style";
import { createEmitter } from "../src/state/emitter";
import { PendingImages } from "../src/state/pending-images.svelte";
import type { Settled } from "../src/state/sync.svelte";
import type { ToolContext } from "../src/tools/context";
import { objectsOf } from "./domain-fixtures";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

export interface FakeContextOptions {
  selection?: readonly string[];
  grid?: number;
  style?: Style;
  upload?: Upload;
  imageSize?: ImageSize;
}

export type Command =
  | { name: "select"; ids: readonly string[] }
  | { name: "toggle"; id: string }
  | { name: "beckon"; target: BeckonTarget }
  | { name: "submit"; ops: readonly ObjectOpDraft[]; action?: AddingAction }
  | { name: "paste"; clipping: Clipping; at: Point }
  | { name: "holdImageAdd"; object: NewObject }
  | { name: "moveImageAdd"; id: string; object: NewObject }
  | { name: "requestNote"; id: string; caret?: number }
  | { name: "refused"; code: string }
  | { name: "toolDone" };

export function fakeContext(objects: readonly BoardObject[], { selection = [], grid = 0, style = {}, upload = { unreachable: true }, imageSize = { width: 40, height: 20 } }: FakeContextOptions = {}) {
  const committed = objectsOf(...objects);
  const previews: Preview[] = [];
  const commands: Command[] = [];
  let selected = [...selection];
  let view: View = createView();
  let actions = 0;
  const images = new PendingImages(
    {
      keepPreview: (preview) => void previews.push(preview),
      dropPreview: (preview) => void previews.splice(previews.indexOf(preview), 1),
      refresh: () => {},
    },
    { settled: createEmitter<Settled>() },
  );

  const shown = (): Objects => previewedObjects(committed, previews);
  const renderList = (): RenderItem[] => layout(shown(), textMeasure, viewScale(view));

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
    toolStyle: () => style,
    grid: () => grid,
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
    beginAdding() {
      actions += 1;

      return actions;
    },
    submit(ops, action) {
      commands.push(action === undefined ? { name: "submit", ops } : { name: "submit", ops, action });

      return `op-${commands.length}`;
    },
    paste: (clipping, at) => void commands.push({ name: "paste", clipping, at }),
    imageSize: () => Promise.resolve(imageSize),
    holdImageAdd(placeholder, upload, send) {
      const held = images.hold(placeholder, upload, send);
      selected = [placeholder.id];
      commands.push({ name: "holdImageAdd", object: placeholder });
      commands.push({ name: "select", ids: [placeholder.id] });

      return held;
    },
    isImageAdd: (id) => images.isPlaceholder(id),
    moveImageAdd: (id, object) => {
      images.move(id, object);
      commands.push({ name: "moveImageAdd", id, object });
    },
    imageAddObject: (id) => images.objectOf(id),
    boardWithout: (preview) =>
      previewedObjects(
        committed,
        previews.filter((each) => each !== preview),
      ),
    requestNote: (id, caret) => void commands.push({ name: "requestNote", id, caret }),
    upload: () => Promise.resolve(upload),
    refused: (code) => void commands.push({ name: "refused", code }),
    toolDone: () => void commands.push({ name: "toolDone" }),
  };

  return {
    ctx,
    commands,
    view: () => view,
    receive: (object: BoardObject) => void committed.set(object.id, object),
    // Shows `preview` over the board, as the board shows a gesture's.
    show: (preview: Preview) => void previews.push(preview),
    submitted: (): ObjectOpDraft[][] => commands.flatMap((command) => (command.name === "submit" ? [[...command.ops]] : [])),
  };
}

export const at = (x: number, y: number): { world: Point; client: Point } => ({ world: { x, y }, client: { x: x * 4, y: y * 4 } });

export const NO_MODIFIERS = { shift: false, space: false };
export const SHIFT = { shift: true, space: false };
