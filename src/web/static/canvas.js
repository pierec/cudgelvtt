import { applyOpEvent, applySnapshot, createModel, newNote } from "./model.js";
import { buildRenderList, createView, draw, noteMeasurer, screenToWorld, worldToScreen } from "./renderer.js";
import { createOpQueue, newId, readEventStream } from "./sync.js";

const TOOLS = ["select", "pan", "room", "shape", "corridor", "note", "door", "image"];
const CHAMBER_PATH = location.pathname.match(/^\/c\/[^/]+/)[0];

const canvas = document.querySelector("canvas");
const context = canvas.getContext("2d");
const toolButtons = [...document.querySelectorAll("button[data-tool]")];

const measureNote = noteMeasurer(context);
const model = createModel();
const view = createView();
const ops = createOpQueue(`${CHAMBER_PATH}/ops`);

// What this client alone holds: none of it is board state.
const local = {
  tool: "select",
  selection: [],
  snapping: true,
  notices: [],
  history: { undo: [], redo: [] },
  renderList: [],
};

let drawScheduled = false;

function scheduleDraw() {
  if (drawScheduled) {
    return;
  }

  drawScheduled = true;
  requestAnimationFrame(() => {
    drawScheduled = false;
    draw(context, devicePixelRatio, view, local.renderList, model.objects);
  });
}

function modelChanged() {
  local.renderList = buildRenderList(model.objects, measureNote);
  scheduleDraw();
}

function fitCanvasToLayout() {
  canvas.width = Math.round(canvas.clientWidth * devicePixelRatio);
  canvas.height = Math.round(canvas.clientHeight * devicePixelRatio);
  scheduleDraw();
}

function selectTool(tool) {
  local.tool = tool;

  for (const button of toolButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
  }
}

function pointerWorldPosition(event) {
  const box = canvas.getBoundingClientRect();

  return screenToWorld(view, event.clientX - box.left, event.clientY - box.top);
}

function placeNote(at) {
  ops.submit({ type: "add", object: newNote(newId(), at.x, at.y) });
}

function installSeam() {
  const seam = {
    get model() {
      return structuredClone({ objects: [...model.objects.values()], meta: model.meta });
    },
    get renderList() {
      return structuredClone(local.renderList);
    },
    get notices() {
      return structuredClone(local.notices);
    },
    get undoDepth() {
      return local.history.undo.length;
    },
    get redoDepth() {
      return local.history.redo.length;
    },
    get selection() {
      return [...local.selection];
    },
    get tool() {
      return local.tool;
    },
    get view() {
      return { ...view };
    },
    get snapping() {
      return local.snapping;
    },
    worldToScreen: (x, y) => worldToScreen(view, x, y),
  };

  Object.defineProperty(window, "__vtt", { value: Object.freeze(seam), writable: false, configurable: false });
}

for (const button of toolButtons) {
  if (TOOLS.includes(button.dataset.tool)) {
    button.addEventListener("click", () => selectTool(button.dataset.tool));
  }
}

canvas.addEventListener("click", (event) => {
  if (local.tool === "note") {
    placeNote(pointerWorldPosition(event));
  }
});

new ResizeObserver(fitCanvasToLayout).observe(canvas);

installSeam();
selectTool(local.tool);

readEventStream(`${CHAMBER_PATH}/events`, {
  snapshot(snapshot) {
    applySnapshot(model, snapshot);
    ops.resync(snapshot.seq);
    modelChanged();
  },

  op(event) {
    applyOpEvent(model, event);
    if (event.client_id === model.clientId) {
      ops.acknowledge(event.op.op_id);
    }
    modelChanged();
  },
});
