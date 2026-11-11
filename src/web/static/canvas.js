import { applyOpEvent, applySnapshot, createModel, newNote } from "./model.js";
import { buildRenderList, createView, draw, entryAt, noteMeasurer, panBy, resetZoom, screenToWorld, worldToScreen, zoomAt } from "./renderer.js";
import { createOpQueue, newId, readEventStream } from "./sync.js";

const TOOLS = ["select", "pan", "room", "shape", "corridor", "note", "door", "image"];
const CHAMBER_PATH = location.pathname.match(/^\/c\/[^/]+/)[0];

const canvas = document.querySelector("canvas");
const context = canvas.getContext("2d");
const resetZoomButton = document.getElementById("reset-zoom");
const snapBox = document.getElementById("snap");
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
    draw(context, devicePixelRatio, view, local.renderList, model.objects, local.selection);
  });
}

function modelChanged() {
  local.renderList = buildRenderList(model.objects, measureNote);
  local.selection = local.selection.filter((id) => model.objects.has(id));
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

function pointerCanvasPosition(event) {
  const box = canvas.getBoundingClientRect();

  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

function selectAt(point, extend) {
  const hit = entryAt(local.renderList, point);

  if (!hit) {
    local.selection = extend ? local.selection : [];
  } else if (!extend) {
    local.selection = [hit.id];
  } else if (!local.selection.includes(hit.id)) {
    local.selection = [...local.selection, hit.id];
  }

  scheduleDraw();
}

const toolClicks = {
  select: (event) => selectAt(pointerWorldPosition(event), event.shiftKey),
  note: (event) => placeNote(pointerWorldPosition(event)),
};

const gesture = { panning: null, spaceHeld: false, moved: false };

function startsPan(event) {
  return event.button === 1 || (event.button === 0 && (gesture.spaceHeld || local.tool === "pan"));
}

function onPointerDown(event) {
  gesture.moved = false;

  if (startsPan(event)) {
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    gesture.panning = { x: event.clientX, y: event.clientY };
  }
}

function onPointerMove(event) {
  if (!gesture.panning) {
    return;
  }

  panBy(view, event.clientX - gesture.panning.x, event.clientY - gesture.panning.y);
  gesture.panning = { x: event.clientX, y: event.clientY };
  gesture.moved = true;
  scheduleDraw();
}

function onPointerUp() {
  gesture.panning = null;
}

function onKeyChange(event, held) {
  if (event.code === "Space" && !["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName)) {
    gesture.spaceHeld = held;
    event.preventDefault();
  }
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

canvas.addEventListener("pointerdown", onPointerDown);
canvas.addEventListener("pointermove", onPointerMove);
canvas.addEventListener("pointerup", onPointerUp);
canvas.addEventListener("pointercancel", onPointerUp);
window.addEventListener("keydown", (event) => onKeyChange(event, true));
window.addEventListener("keyup", (event) => onKeyChange(event, false));

canvas.addEventListener("click", (event) => {
  if (event.button === 0 && !gesture.moved && !gesture.spaceHeld) {
    toolClicks[local.tool]?.(event);
  }
});

canvas.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    const at = pointerCanvasPosition(event);
    zoomAt(view, at.x, at.y, event.deltaY);
    scheduleDraw();
  },
  { passive: false },
);

resetZoomButton.addEventListener("click", () => {
  resetZoom(view);
  scheduleDraw();
});

snapBox.addEventListener("change", () => {
  local.snapping = snapBox.checked;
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
