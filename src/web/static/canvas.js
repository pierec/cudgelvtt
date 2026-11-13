import { createClearConfirmation, createNamePrompt, createNoteEditor, createPopover, createRejoinOverlay, createSharePanel, createTopBar, showConnection, showNotices, showRoster } from "./dom.js";
import { MAX_POLYGON_POINTS, MIN_POLYGON_POINTS, applyOpEvent, applyPresence, applySnapshot, byZThenId, changedProps, createModel, createPreview, dragPosition, dropPatch, edgeMiddles, gesturePatch, gridPoint, gridResizePatch, hasArea, isPolygon, isResizable, labelContains, lineEndAt, newBox, newImage, newFeature, newLine, newNote, newPolygon, ownName, polygonVertices, pendingPlacement, previewedObjects, reframed, reshapedPolygon, resizePatch, sameLineEnd, styleChange, styleOf, wallSnap, worldAnchor } from "./model.js";
import { STEP_SUPERSEDED, STEP_TARGET_GONE, createHistory } from "./history.js";
import { HANDLE_REACH, LINE_REACH, buildRenderList, createImageCache, createView, draw, entryAt, handleAt, noteMeasurer, panBy, resetZoom, screenToWorld, worldToScreen, zoomAt } from "./renderer.js";
import { createOpQueue, newId, postName, readEventStream } from "./sync.js";

const PLACING_TOOLS = ["room", "shape", "line", "note", "feature", "image"];
const TOOLS = ["select", "pan", "room", "shape", "line", "note", "feature", "image", "paintbrush"];
const WHEEL_LINE_PIXELS = 40;
const TEXT_ENTRY = "input, textarea, select, [contenteditable]";
const SPACE_ACTIVATED = `${TEXT_ENTRY}, button, a[href], summary`;
const CHAMBER_PATH = location.pathname.match(/^\/c\/[^/]+/)[0];
const NOTICE_MS = 6000;
const RECONNECT_DELAYS_MS = [250, 500, 1000, 2000, 4000];
const SESSION_REFUSAL = "invalid_session";
const UNAUTHORIZED = 401;
const LOST_SOUL = /^Lost soul #[0-9A-Z]{4}$/;
const REMEMBERED_NAME_KEY = "cudgelvtt.name";
const MAX_DISPLAY_NAME_LENGTH = 40;

const REFUSAL_MESSAGES = {
  invalid_session: "Your session has ended; rejoin to keep editing.",
  object_quota_exceeded: "The board holds as many objects as it may.",
  image_quota_exceeded: "The chamber holds as many images as it may.",
  image_too_large: "That image is too large.",
  payload_too_large: "That change is too large.",
};

const DISCARDED_STEP_MESSAGES = {
  [STEP_SUPERSEDED]: "Someone else has changed that since, so it was not undone.",
  [STEP_TARGET_GONE]: "Someone else has removed what that changed, so it was not undone.",
};

const NAME_REFUSAL_MESSAGES = {
  name_taken: "Someone here already goes by that name.",
  invalid_display_name: "Enter a name of 1 to 40 characters.",
};
const GENERIC_NAME_REFUSAL = "Could not take that name. Try again.";

const canvas = document.querySelector("canvas");
const context = canvas.getContext("2d");
const resetZoomButton = document.getElementById("reset-zoom");
const undoButton = document.getElementById("undo");
const redoButton = document.getElementById("redo");
const snapBox = document.getElementById("snap");
const toolButtons = [...document.querySelectorAll("button[data-tool]")];
const keepToolButton = document.getElementById("keep-tool");
const rosterList = document.getElementById("roster");
const rosterCount = document.getElementById("roster-count");
const noticeList = document.getElementById("notices");
const connectionBanner = document.getElementById("connection-banner");
const resyncingIndicator = document.getElementById("resyncing");

const topBar = createTopBar(document.getElementById("chamber-name"), document.getElementById("grid-period"), (patch) => ops.submit({ type: "meta", patch }));

createSharePanel(document.getElementById("share-panel"), document.getElementById("share"), `${location.origin}${CHAMBER_PATH}`);
createClearConfirmation(document.getElementById("clear-confirmation"), document.getElementById("clear"), () => ops.submit({ type: "clear" }));

const rejoinOverlay = createRejoinOverlay(document.getElementById("rejoin"), rejoin);
const namePrompt = createNamePrompt(document.getElementById("name-prompt"), (name) => takeName(name, { prompted: true }));

document.getElementById("rename").addEventListener("click", () => namePrompt.open(ownName(model)));

const measureNote = noteMeasurer(context);
const model = createModel();
const view = createView();
const ops = createOpQueue(`${CHAMBER_PATH}/ops`, opSettled);
const pendingDeletes = new Set();
const undoHistory = createHistory({ send: (op) => ops.submit(op), onChange: showHistory, onDiscarded: (reason) => notify(DISCARDED_STEP_MESSAGES[reason]) });

const editor = createNoteEditor({ canvas, view, shown: () => local.shown, commit: commitNoteText });
const popover = createPopover(document.getElementById("popover"), {
  size: commitSize,
  prop: commitProp,
  front: () => reorderSelection(true),
  back: () => reorderSelection(false),
  remove: deleteSelection,
}, `cudgelvtt.colors.${CHAMBER_PATH}`);

const SIZE_READOUT_GAP = 16;

// What this client alone holds: none of it is board state.
const local = {
  tool: "select",
  brushStyle: null,
  selection: [],
  snapping: true,
  notices: [],
  previews: [],
  shown: model.objects,
  renderList: [],
  connection: "connecting",
  synced: false,
  handledLostSoul: "",
  naming: false,
  drawing: null,
  keepTool: false,
};

const selectOnEcho = new Set();

const images = createImageCache(`${CHAMBER_PATH}/img`, () => scheduleDraw());

let drawScheduled = false;

function scheduleDraw() {
  if (drawScheduled) {
    return;
  }

  drawScheduled = true;
  requestAnimationFrame(() => {
    drawScheduled = false;
    draw(context, devicePixelRatio, view, local.renderList, local.shown, local.selection, images, local.drawing?.vertices ?? null, sizeReadout());
    editor.follow();
    popover.show(selectedObjects());
  });
}

// The size of the room or shape being drawn or resized, as `<w> × <h>` in whole world units just below it ([UI-25],
// [UI-25b], [UI-25c]), or null when no such gesture is under way ([UI-25d]).
function sizeReadout() {
  const id = pointer.gesture?.sizedId;
  const object = local.shown.get(id);
  const entry = local.renderList.find((candidate) => candidate.id === id);
  if (!object || !entry || !(pointer.gesture.preview.adds.has(id) || pointer.gesture.preview.patches.has(id))) {
    return null;
  }

  const bottom = Math.max(...entry.corners.map((corner) => corner.y));

  return { text: `${Math.round(object.w)} × ${Math.round(object.h)}`, x: entry.center.x, y: bottom + SIZE_READOUT_GAP };
}

function showBoard() {
  topBar.show(model.meta);
  local.shown = previewedObjects(model.objects, local.previews);
  local.renderList = buildRenderList(local.shown, measureNote);
  local.selection = local.selection.filter((id) => local.shown.has(id));
  scheduleDraw();
}

// The board changed under whatever gesture is in progress, which may have to restate its preview.
function boardChanged() {
  showBoard();

  if (pointer.gesture?.reshow) {
    pointer.gesture.reshow();
    showBoard();
  }
}

function fitCanvasToLayout() {
  canvas.width = Math.round(canvas.clientWidth * devicePixelRatio);
  canvas.height = Math.round(canvas.clientHeight * devicePixelRatio);
  scheduleDraw();
}

function selectedObjects() {
  return local.selection.map((id) => local.shown.get(id)).filter(Boolean);
}

function selectTool(tool) {
  editor.finish();
  abandonPolygon();
  local.tool = tool;
  local.brushStyle = null;

  for (const button of toolButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
  }
}

// A placing tool is one-shot: the select tool comes back once it has placed or selected an object, unless the
// tool is kept ([UI-24g], [UI-24h], [UI-24i]).
function returnToSelect() {
  if (!local.keepTool && PLACING_TOOLS.includes(local.tool)) {
    selectTool("select");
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

function entryUnder(point) {
  return entryAt(local.renderList, point, LINE_REACH / view.zoom);
}

function selectAt(point, extend) {
  const hit = entryUnder(point);

  if (!hit) {
    local.selection = extend ? local.selection : [];
  } else if (!extend) {
    local.selection = [hit.id];
  } else if (!local.selection.includes(hit.id)) {
    local.selection = [...local.selection, hit.id];
  }

  scheduleDraw();

  return Boolean(hit);
}

function selectWithTool(point, extend) {
  if (selectAt(point, extend)) {
    returnToSelect();
  }
}

// The resize handle of the one selected object that lies under a point, if any.
function handleUnder(point) {
  const entry = local.selection.length === 1 ? local.renderList.find((candidate) => candidate.id === local.selection[0]) : undefined;
  const object = entry && local.shown.get(entry.id);
  if (!object || !isResizable(object) || isPolygon(object)) {
    return null;
  }

  const corner = handleAt(entry, point, HANDLE_REACH / view.zoom);

  return corner < 0 ? null : { object, corner, at: entry.corners[corner] };
}

// The vertex or edge handle of the one selected `poly` room or shape that lies under a point, if any: `index` is
// the vertex, or for an edge handle the vertex the edge starts at. A turned polygon offers none.
function polygonHandleUnder(point) {
  const entry = local.selection.length === 1 ? local.renderList.find((candidate) => candidate.id === local.selection[0]) : undefined;
  const object = entry && local.shown.get(entry.id);
  if (!isPolygon(object) || object.rot) {
    return null;
  }

  const reach = HANDLE_REACH / view.zoom;
  const near = (at) => Math.hypot(at.x - point.x, at.y - point.y) <= reach;
  const vertices = polygonVertices(object, local.shown);
  const vertex = vertices.findIndex(near);

  if (vertex >= 0) {
    return { object, index: vertex, at: vertices[vertex], edge: false };
  }

  if (vertices.length >= MAX_POLYGON_POINTS) {
    return null;
  }

  const middles = edgeMiddles(vertices);
  const edge = middles.findIndex(near);

  return edge < 0 ? null : { object, index: edge, at: middles[edge], edge: true };
}

function clickToSelect(event) {
  const point = pointerWorldPosition(event);

  if (!handleUnder(point) && !polygonHandleUnder(point)) {
    selectAt(point, event.shiftKey);
  }
}

// With the room or shape tool, a click on empty board starts a polygon and each later click adds a vertex,
// snapped, wherever it lands ([UI-27], [UI-27c]); a click on the first vertex finishes it ([UI-27b]). A click
// on an object while none is being drawn selects it ([UI-24c]).
function clickPolygonTool(event) {
  const clicked = pointerWorldPosition(event);

  if (!local.drawing) {
    if (entryUnder(clicked)) {
      selectWithTool(clicked, event.shiftKey);
      return;
    }

    local.drawing = { kind: local.tool, vertices: [] };
  }

  const vertices = local.drawing.vertices;
  const reach = HANDLE_REACH / view.zoom;
  const near = (vertex) => vertex && Math.hypot(clicked.x - vertex.x, clicked.y - vertex.y) <= reach;

  if (near(vertices[0]) && vertices.length >= MIN_POLYGON_POINTS) {
    finishPolygon();
    return;
  }

  const vertex = gridPoint(clicked, gestureGrid());
  const last = vertices[vertices.length - 1];
  const repeated = near(vertices[0]) || near(last) || (last && last.x === vertex.x && last.y === vertex.y);

  if (!repeated && vertices.length < MAX_POLYGON_POINTS) {
    vertices.push(vertex);
  }

  scheduleDraw();
}

// The polygon being drawn becomes one `add`, parented like any room or shape; fewer than three vertices add
// nothing ([UI-27b]).
function finishPolygon() {
  const drawing = local.drawing;
  if (!drawing) {
    return;
  }

  local.drawing = null;

  const polygon = newPolygon(drawing.kind, newId(), drawing.vertices);
  if (!polygon) {
    scheduleDraw();
    return;
  }

  const placed = { ...polygon, ...dropPatch(polygon, { x: polygon.x, y: polygon.y }, local.shown) };
  const preview = createPreview();

  preview.adds.set(placed.id, placed);
  submitPreviewed({ type: "add", object: placed }, preview);
  returnToSelect();
}

function abandonPolygon() {
  if (local.drawing) {
    local.drawing = null;
    scheduleDraw();
  }
}

const toolClicks = {
  select: clickToSelect,
  room: clickPolygonTool,
  shape: clickPolygonTool,
  line: (event) => selectWithTool(pointerWorldPosition(event), event.shiftKey),
  note: (event) => placeNoteOrSelect(event),
  feature: (event) => placeFeatureOrSelect(event),
  paintbrush: (event) => paintOrPickUp(event),
};

// The grid period that what this member creates, moves or resizes now snaps to ([UI-8b]), or 0 while they have
// snapping off ([UI-8]). A gesture asks once at its press, so a period changed meanwhile applies from the next
// gesture and moves nothing already placed ([OBJ-3b]).
function gestureGrid() {
  return local.snapping ? model.meta.grid_period : 0;
}

// A gesture runs from a press to its release. `move` follows the pointer and may fill `preview`;
// `release` returns the ops the gesture comes to, none when it changed nothing.
function panGesture(event) {
  let last = { x: event.clientX, y: event.clientY };

  return {
    move(moved) {
      panBy(view, moved.clientX - last.x, moved.clientY - last.y);
      last = { x: moved.clientX, y: moved.clientY };
    },

    release: () => [],
  };
}

// The gesture that edits `object` by carrying one of its points as far as the pointer has travelled since
// the press. `valuesAt` gives the object's values with the point carried somewhere, snapping it if it snaps;
// `releasedAt` those it is left with there, when they differ. `carries` are the fields it changes. Every such
// gesture follows the same rules:
// - It starts from what is shown, so one begun while an earlier op is pending builds on that op's preview.
// - A point the pointer brings back to where it started is no edit, whatever the values would be, snapped or
//   not ([SYNC-8b]): nothing is previewed and nothing sent. A point that travelled and snaps back to where it
//   was gives values identical to the object's, so that is none either.
// - Otherwise the preview is the patch a release would send ([gesturePatch]): what the gesture changed,
//   and the placement its own pending ops had given the object at the press. What another member
//   changes meanwhile shows through and is left alone, unless the gesture changes that field too.
// - The carried point stays under the pointer: if the object is reparented or its parent moves meanwhile,
//   the values are worked out against the frame it has by then ([reframed]).
// - What it reads but neither carries nor holds, such as the size a move picks the drop-parent by, is the
//   object as shown by then.
function editGesture(event, object, point, carries, valuesAt, releasedAt = valuesAt) {
  const pressed = pointerWorldPosition(event);
  const held = pendingPlacement(object, model.objects.get(object.id));
  const pressAnchor = worldAnchor({ parent: object.parent, x: 0, y: 0 }, local.shown);
  const preview = createPreview();
  let carried = point;

  const travelled = () => carried.x !== point.x || carried.y !== point.y;

  function patchFrom(valuesOf) {
    if (!travelled()) {
      return {};
    }

    const shown = local.shown.get(object.id) ?? object;
    const parent = held.includes("parent") ? object.parent : shown.parent;
    const ownFields = Object.fromEntries(["parent", ...carries, ...held].map((field) => [field, object[field]]));
    const basis = reframed({ ...shown, ...ownFields }, pressAnchor, parent, local.shown);

    return gesturePatch(basis, valuesOf(basis, carried), held);
  }

  function show(patch) {
    if (Object.keys(patch).length > 0) {
      preview.patches.set(object.id, patch);
    } else {
      preview.patches.delete(object.id);
    }
  }

  return {
    preview,

    reshow: () => show(patchFrom(valuesAt)),

    move(moved) {
      const at = pointerWorldPosition(moved);

      carried = { x: point.x + (at.x - pressed.x), y: point.y + (at.y - pressed.y) };
      show(patchFrom(valuesAt));

      if (travelled()) {
        local.selection = [object.id];
      }
    },

    release() {
      const patch = patchFrom(releasedAt);
      show(patch);

      return Object.keys(patch).length > 0 ? [{ type: "update", id: object.id, patch }] : [];
    },
  };
}

// The end of the one selected line that lies under a point, if any, at its resolved position.
function lineEndUnder(point) {
  const entry = local.selection.length === 1 ? local.renderList.find((candidate) => candidate.id === local.selection[0]) : undefined;
  const line = entry && local.shown.get(entry.id);
  if (line?.kind !== "line") {
    return null;
  }

  const reach = HANDLE_REACH / view.zoom;
  const [nearest] = entry.ends.map((at, index) => ({ index, at, distance: Math.hypot(at.x - point.x, at.y - point.y) })).sort((a, b) => a.distance - b.distance);

  return nearest.distance <= reach ? { line, index: nearest.index, at: nearest.at } : null;
}

// Dragging an end of the selected line attaches it to the object it is released over or near, or leaves it Free
// where it is dropped ([LINE-5], [LINE-5b], [LINE-5c]).
function lineEndGesture(event) {
  const end = lineEndUnder(pointerWorldPosition(event));
  if (!end) {
    return null;
  }

  const grid = gestureGrid();
  const reach = model.meta.grid_period;
  const pressed = pointerWorldPosition(event);
  const grab = { x: pressed.x - end.at.x, y: pressed.y - end.at.y };

  function draggedTo(basis, carried) {
    const points = basis.props.points;
    const pointer = { x: carried.x + grab.x, y: carried.y + grab.y };
    const moved = lineEndAt(basis, pointer, carried, local.shown, reach, grid);

    if (sameLineEnd(moved, points[end.index])) {
      return { props: basis.props };
    }

    return { props: { ...basis.props, points: points.map((each, index) => (index === end.index ? moved : each)) } };
  }

  return editGesture(event, end.line, end.at, ["props"], draggedTo);
}

// Dragging a vertex handle of the selected polygon moves that vertex, and dragging an edge handle inserts one
// there and moves it, snapped; the box is refitted to the vertices ([UI-28], [UI-28b]).
function polygonGesture(event) {
  const handle = polygonHandleUnder(pointerWorldPosition(event));
  if (!handle) {
    return null;
  }

  const grid = gestureGrid();
  const { index, edge } = handle;

  function reshaped(basis, carried) {
    const vertices = polygonVertices(basis, local.shown);
    const at = gridPoint(carried, grid);
    const unchanged = { props: basis.props };

    if (index >= vertices.length || (!edge && at.x === vertices[index].x && at.y === vertices[index].y)) {
      return unchanged;
    }

    const moved = edge ? vertices.toSpliced(index + 1, 0, at) : vertices.with(index, at);

    return reshapedPolygon(basis, moved, local.shown) ?? unchanged;
  }

  return editGesture(event, handle.object, handle.at, ["x", "y", "w", "h", "props"], reshaped);
}

// Double-clicking a vertex handle of the selected polygon removes that vertex, keeping at least three ([UI-28c]).
function removePolygonVertex(point) {
  const handle = polygonHandleUnder(point);
  if (!handle || handle.edge) {
    return false;
  }

  const vertices = polygonVertices(handle.object, local.shown);
  const values = vertices.length > MIN_POLYGON_POINTS ? reshapedPolygon(handle.object, vertices.toSpliced(handle.index, 1), local.shown) : null;

  if (values) {
    submitPatch(handle.object.id, values);
  }

  return true;
}

// The entry whose drawn label lies under a point, topmost first.
function labelEntryUnder(point) {
  return local.renderList.findLast((entry) => entry.label && labelContains(entry.label, point));
}

// Dragging the label of the one selected object moves only the label, adding to its offset and never snapped
// ([UI-30], [UI-30c]).
function labelGesture(event) {
  const point = pointerWorldPosition(event);
  const entry = local.selection.length === 1 ? local.renderList.find((candidate) => candidate.id === local.selection[0]) : undefined;
  const object = entry?.label && labelContains(entry.label, point) ? local.shown.get(entry.id) : undefined;
  if (!object) {
    return null;
  }

  const at = { x: entry.label.x, y: entry.label.y };

  function draggedTo(basis, carried) {
    const offset = basis.props.label_at ?? { dx: 0, dy: 0 };

    return { props: { ...basis.props, label_at: { dx: offset.dx + carried.x - at.x, dy: offset.dy + carried.y - at.y } } };
  }

  return editGesture(event, object, at, ["props"], draggedTo);
}

// An unselected object is moved by its label as by its body, whichever is drawn later ([UI-30b]).
function moveGesture(event) {
  const point = pointerWorldPosition(event);
  const body = entryUnder(point);
  const label = labelEntryUnder(point);
  const top = label && (!body || local.renderList.indexOf(label) > local.renderList.indexOf(body)) ? label : body;
  const object = local.shown.get(top?.id);
  if (!object) {
    return null;
  }

  const grid = gestureGrid();
  const movedTo = (basis, anchor) => dragPosition(basis, anchor, local.shown, grid);
  const droppedAt = (basis, anchor) => dropPatch(basis, anchor, local.shown, grid);

  return editGesture(event, object, worldAnchor(object, local.shown), ["x", "y"], movedTo, droppedAt);
}

// Dragging a corner of the one selected object resizes it; the opposite corner stays put.
function resizeGesture(event) {
  const handle = handleUnder(pointerWorldPosition(event));
  if (!handle) {
    return null;
  }

  const { object, corner, at } = handle;
  const reach = (2 * HANDLE_REACH) / view.zoom;
  const smallest = { w: Math.min(reach, object.w), h: Math.min(reach, object.h) };
  const grid = gestureGrid();

  function resizedTo(basis, to) {
    if (grid > 0) {
      return gridResizePatch(basis, corner, at, to, smallest, grid, worldAnchor({ parent: basis.parent, x: 0, y: 0 }, local.shown));
    }

    return resizePatch(basis, corner, { x: to.x - at.x, y: to.y - at.y }, smallest);
  }

  const gesture = editGesture(event, object, at, ["x", "y", "w", "h"], resizedTo);

  return object.kind === "room" || object.kind === "shape" ? { ...gesture, sizedId: object.id } : gesture;
}

function boxGesture(kind) {
  return (event) => {
    const id = newId();
    const grid = gestureGrid();
    const corner = gridPoint(pointerWorldPosition(event), grid);
    const preview = createPreview();
    let box = newBox(kind, id, corner, corner);

    return {
      preview,
      sizedId: id,

      move(moved) {
        box = newBox(kind, id, corner, gridPoint(pointerWorldPosition(moved), grid));

        if (hasArea(box)) {
          preview.adds.set(id, box);
        } else {
          preview.adds.delete(id);
        }
      },

      release: () => (hasArea(box) ? [{ type: "add", object: box }] : []),
    };
  };
}

// Dragging with the line tool draws an elbow line from the press to the release, each end attached or Free as a
// dragged end would be ([UI-16]); a click without a drag draws nothing ([UI-24e]).
function lineGesture(event) {
  const id = newId();
  const grid = gestureGrid();
  const reach = model.meta.grid_period;
  const from = pointerWorldPosition(event);
  const preview = createPreview();
  let line = null;

  return {
    preview,

    move(moved) {
      line = newLine(id, from, pointerWorldPosition(moved), local.shown, reach, grid);

      if (line) {
        preview.adds.set(id, line);
      } else {
        preview.adds.delete(id);
      }
    },

    release: () => (line ? [{ type: "add", object: line }] : []),
  };
}

const toolGestures = {
  select: (event) => polygonGesture(event) ?? resizeGesture(event) ?? lineEndGesture(event) ?? labelGesture(event) ?? moveGesture(event),
  pan: panGesture,
  line: lineGesture,
  room: boxGesture("room"),
  shape: boxGesture("shape"),
};

const pointer = { gesture: null, pressedAt: null, moved: false, spaceHeld: false };

function gestureFor(event) {
  if (event.button === 1 || (event.button === 0 && pointer.spaceHeld)) {
    return panGesture(event);
  }

  return event.button === 0 ? (toolGestures[local.tool]?.(event) ?? null) : null;
}

function onPointerDown(event) {
  if (pointer.gesture) {
    return;
  }

  editor.finish();

  pointer.moved = false;
  pointer.pressedAt = { x: event.clientX, y: event.clientY };
  pointer.gesture = gestureFor(event);

  if (!pointer.gesture) {
    return;
  }

  canvas.setPointerCapture(event.pointerId);

  if (pointer.gesture.preview) {
    local.previews.push(pointer.gesture.preview);
  } else {
    event.preventDefault();
  }
}

function onPointerMove(event) {
  if (!pointer.gesture || (event.clientX === pointer.pressedAt.x && event.clientY === pointer.pressedAt.y && !pointer.moved)) {
    return;
  }

  pointer.moved = true;
  pointer.gesture.move(event);

  if (pointer.gesture.preview) {
    showBoard();
  } else {
    scheduleDraw();
  }
}

function abandonGesture() {
  if (pointer.gesture) {
    endGesture([]);
  }
}

function onPointerUp(event) {
  if (!pointer.gesture) {
    return;
  }

  onPointerMove(event);
  endGesture(pointer.gesture.release());
}

function endGesture(issued) {
  const preview = pointer.gesture.preview;
  pointer.gesture = null;

  const opIds = issued.map((op) => {
    expectSelectionOnEcho(op);
    return submitAction(op);
  });

  if (issued.some((op) => op.type === "add")) {
    returnToSelect();
  }

  if (preview) {
    preview.awaiting = new Set(opIds);
    dropSettledPreviews();
  }

  showBoard();
}

// A preview outlives its gesture until every op the gesture issued is echoed or refused ([SYNC-7b]).
function dropSettledPreviews() {
  const live = pointer.gesture?.preview;
  const kept = local.previews.filter((preview) => preview.awaiting.size > 0 || preview === live);
  const dropped = kept.length < local.previews.length;

  local.previews = kept;

  return dropped;
}

// Every refused op or upload leaves a notice for a while ([UI-11], [MEM-2]); a refused session also opens the
// rejoin overlay over the board ([CHAM-6b]).
function refused(code) {
  notify(REFUSAL_MESSAGES[code] ?? `The change was refused: ${code}.`, code);

  if (code === SESSION_REFUSAL) {
    rejoinOverlay.open();
  }
}

function notify(message, code = "") {
  const notice = { code, message };

  local.notices = [...local.notices, notice];
  showNotices(noticeList, local.notices);

  setTimeout(() => {
    local.notices = local.notices.filter((shown) => shown !== notice);
    showNotices(noticeList, local.notices);
  }, NOTICE_MS);
}

// The display name last taken in this browser, in any chamber ([UI-14b]).
function rememberedName() {
  try {
    return localStorage.getItem(REMEMBERED_NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

function rememberName(name) {
  try {
    localStorage.setItem(REMEMBERED_NAME_KEY, name);
  } catch {}
}

// A member entering under a lost-soul name takes the remembered name, or is asked for one ([UI-14]); each
// lost-soul name is handled once, so a dismissed prompt does not come back when the stream reconnects.
function nameOnEntry() {
  const name = ownName(model);
  if (!LOST_SOUL.test(name) || name === local.handledLostSoul) {
    return;
  }

  local.handledLostSoul = name;

  const remembered = rememberedName();
  if (remembered === "") {
    namePrompt.open();
  } else {
    takeName(remembered, { prompted: false });
  }
}

// A name answered in the prompt is refused inside it ([UI-14d]); a refused remembered name opens the prompt.
async function takeName(name, { prompted }) {
  if (local.naming) {
    return;
  }

  const refusal = name === "" || [...name].length > MAX_DISPLAY_NAME_LENGTH ? "invalid_display_name" : await requestName(name);

  if (refusal === null) {
    rememberName(name);
    namePrompt.close();
  } else if (refusal === SESSION_REFUSAL) {
    namePrompt.close();
    refused(refusal);
  } else {
    if (!prompted) {
      namePrompt.open();
    }
    namePrompt.refuse(NAME_REFUSAL_MESSAGES[refusal] ?? GENERIC_NAME_REFUSAL);
  }
}

async function requestName(name) {
  local.naming = true;
  try {
    return await postName(`${CHAMBER_PATH}/name`, name);
  } finally {
    local.naming = false;
  }
}

// Without a valid session the chamber page is the join form, which leads back to the board once joined.
function rejoin() {
  location.assign(CHAMBER_PATH);
}

function opSettled(op, outcome) {
  const { refusal, unsent } = outcome;
  undoHistory.settled(op, outcome);

  if (refusal !== null) {
    refused(refusal);
  } else if (unsent) {
    connectionLost();
  }

  if (op.type === "delete") {
    pendingDeletes.delete(op.id);
  }

  if (op.type === "add") {
    selectOnEcho.delete(op.object.id);
  }

  for (const preview of local.previews) {
    preview.awaiting.delete(op.op_id);
  }

  if (dropSettledPreviews()) {
    boardChanged();
  }
}

function matches(target, selector) {
  return target instanceof Element && target.closest(selector) !== null;
}

function onSpace(event, held) {
  if (!held) {
    pointer.spaceHeld = false;
  }

  if (matches(event.target, SPACE_ACTIVATED)) {
    return;
  }

  pointer.spaceHeld = held;
  event.preventDefault();
}

function onKeyDown(event) {
  if (event.code === "Space") {
    onSpace(event, true);
  } else if (local.drawing && (event.key === "Enter" || event.key === "Escape") && !matches(event.target, TEXT_ENTRY)) {
    event.preventDefault();
    if (event.key === "Enter") {
      finishPolygon();
    } else {
      abandonPolygon();
    }
  } else if (event.key === "Escape" && local.tool === "paintbrush") {
    local.brushStyle = null;
  } else if (event.key === "Delete" && !event.repeat && !matches(event.target, TEXT_ENTRY)) {
    deleteSelection();
  } else if (isHistoryShortcut(event) && !matches(event.target, TEXT_ENTRY)) {
    event.preventDefault();
    if (event.shiftKey) {
      undoHistory.redo();
    } else {
      undoHistory.undo();
    }
  }
}

// Ctrl+Z or Cmd+Z, with Shift for redo ([UNDO-13]); in a text field it is left to the field ([UNDO-13b]).
function isHistoryShortcut(event) {
  return (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "z";
}

function showHistory() {
  undoButton.disabled = undoHistory.undoDepth() === 0;
  redoButton.disabled = undoHistory.redoDepth() === 0;
}

// An op of a user action: every one sent while handling the same event is one undo step ([UNDO-3]).
function submitAction(op) {
  const opId = ops.submit(op);
  undoHistory.action(opId);

  return opId;
}

function onKeyUp(event) {
  if (event.code === "Space") {
    onSpace(event, false);
  }
}

function expectSelectionOnEcho(op) {
  if (op.type === "add") {
    selectOnEcho.add(op.object.id);
  }
}

// Sends an op and shows its effect until it is echoed or refused, as a gesture's preview does.
function submitPreviewed(op, preview) {
  expectSelectionOnEcho(op);
  preview.awaiting.add(submitAction(op));
  local.previews.push(preview);
  boardChanged();
}

function placeNoteOrSelect(event) {
  const clicked = pointerWorldPosition(event);

  if (entryUnder(clicked)?.kind === "note") {
    selectWithTool(clicked, event.shiftKey);
    return;
  }

  placeNote(clicked);
}

function placeNote(clicked) {
  const at = gridPoint(clicked, gestureGrid());
  const note = newNote(newId(), at.x, at.y);
  const placed = { ...note, ...dropPatch(note, at, local.shown) };
  const preview = createPreview();

  preview.adds.set(placed.id, placed);
  submitPreviewed({ type: "add", object: placed }, preview);
  returnToSelect();
  editor.open(placed.id);
}

// The first click picks up the clicked object's style; each later one applies it as one `update` ([UI-23]).
function paintOrPickUp(event) {
  const hit = entryUnder(pointerWorldPosition(event));
  const object = hit && local.shown.get(hit.id);
  if (!object) {
    return;
  }

  if (!local.brushStyle) {
    local.brushStyle = styleOf(object);
    return;
  }

  const change = styleChange(object, local.brushStyle);
  if (Object.keys(change).length > 0) {
    commitProps(object.id, change);
  }
}

function placeFeatureOrSelect(event) {
  const clicked = pointerWorldPosition(event);
  const hit = entryUnder(clicked);

  if (hit?.kind === "feature") {
    selectWithTool(clicked, event.shiftKey);
    return;
  }

  const wall = wallSnap(clicked, local.shown, gestureGrid());
  const center = wall?.point ?? gridPoint(clicked, gestureGrid());
  const feature = newFeature(newId(), center, model.meta.grid_period);
  const placed = { ...feature, ...dropPatch(feature, { x: feature.x, y: feature.y }, local.shown, 0, wall?.room) };
  const preview = createPreview();

  preview.adds.set(placed.id, placed);
  submitPreviewed({ type: "add", object: placed }, preview);
  returnToSelect();
}

async function uploadImage(file) {
  try {
    const response = await fetch(`${CHAMBER_PATH}/img`, { method: "POST", headers: { "Content-Type": file.type }, body: file });
    if (response.ok) {
      return await response.json();
    }

    const reply = await response.json().catch(() => ({}));
    refused(String(reply.error ?? response.status));
  } catch {
    connectionLost();
  }

  return null;
}

async function placeImage(file, dropped, droppedTool) {
  const at = gridPoint(dropped, gestureGrid());
  const uploaded = await uploadImage(file);
  if (!uploaded) {
    return;
  }

  const image = newImage(newId(), at.x, at.y, uploaded);
  const placed = { ...image, ...dropPatch(image, at, local.shown) };
  const preview = createPreview();

  preview.adds.set(placed.id, placed);
  submitPreviewed({ type: "add", object: placed }, preview);

  if (droppedTool === "image" && local.tool === "image") {
    returnToSelect();
  }
}

function onDragOver(event) {
  event.preventDefault();
}

function onDrop(event) {
  event.preventDefault();

  const file = [...(event.dataTransfer?.files ?? [])].find((candidate) => candidate.type.startsWith("image/"));
  if (file) {
    placeImage(file, pointerWorldPosition(event), local.tool);
  }
}

function commitProps(id, change) {
  const object = local.shown.get(id);
  const props = changedProps(object.props, change);
  const preview = createPreview();

  preview.patches.set(id, { props });
  submitPreviewed({ type: "update", id, patch: { props } }, preview);
}

function commitNoteText(id, text) {
  commitProps(id, { text });
}

function commitProp(id, name, value) {
  if (local.shown.has(id)) {
    commitProps(id, { [name]: value });
  }
}

function commitSize(id, field, value) {
  if (local.shown.has(id)) {
    submitPatch(id, { [field]: value });
  }
}

function submitPatch(id, patch) {
  const preview = createPreview();

  preview.patches.set(id, patch);
  submitPreviewed({ type: "update", id, patch }, preview);
}

// Brings the selection above everything else, or sends it below, as one `z` patch per object that keeps
// their order among themselves ([OBJ-4d]). A selection already clear of the rest is left alone.
function reorderSelection(toFront) {
  const chosen = selectedObjects().sort(byZThenId);
  const chosenIds = new Set(chosen.map((object) => object.id));
  const others = [...local.shown.values()].filter((object) => !chosenIds.has(object.id));

  if (chosen.length === 0) {
    return;
  }

  const first = chosen[0].z;
  const last = chosen[chosen.length - 1].z;
  const settled = toFront ? others.every((object) => object.z < first) : others.every((object) => object.z > last);
  if (settled) {
    return;
  }

  const everything = [...local.shown.values()];
  const edge = toFront ? Math.max(...everything.map((object) => object.z)) + 1 : Math.min(...everything.map((object) => object.z)) - 1;

  for (const object of chosen) {
    submitPatch(object.id, { z: toFront ? edge + (object.z - first) : edge - (last - object.z) });
  }
}

function deleteSelection() {
  for (const id of local.selection.filter((selected) => !pendingDeletes.has(selected))) {
    pendingDeletes.add(id);
    submitAction({ type: "delete", id });
  }
}

function wheelPixels(event) {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
    return event.deltaY * WHEEL_LINE_PIXELS;
  }

  return event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? event.deltaY * canvas.clientHeight : event.deltaY;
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
      return undoHistory.undoDepth();
    },
    get redoDepth() {
      return undoHistory.redoDepth();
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
    get sizeReadout() {
      return sizeReadout();
    },
    get drawing() {
      return local.drawing ? structuredClone(local.drawing.vertices) : null;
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

keepToolButton.addEventListener("click", () => {
  local.keepTool = !local.keepTool;
  keepToolButton.setAttribute("aria-pressed", String(local.keepTool));
});

canvas.addEventListener("pointerdown", onPointerDown);
canvas.addEventListener("pointermove", onPointerMove);
canvas.addEventListener("pointerup", onPointerUp);
canvas.addEventListener("pointercancel", abandonGesture);
canvas.addEventListener("dragover", onDragOver);
canvas.addEventListener("drop", onDrop);
canvas.addEventListener("lostpointercapture", abandonGesture);

window.addEventListener("keydown", onKeyDown);
window.addEventListener("keyup", onKeyUp);
window.addEventListener("blur", () => {
  pointer.spaceHeld = false;
});

// A control pressed with the mouse does not take the keyboard, so Space goes on meaning pan;
// reached with Tab it is focused, and Space presses it.
const popoverButtons = document.querySelectorAll("#popover button");

undoButton.addEventListener("click", () => undoHistory.undo());
redoButton.addEventListener("click", () => undoHistory.redo());

for (const control of [resetZoomButton, undoButton, redoButton, snapBox.closest("label"), ...toolButtons, keepToolButton, ...popoverButtons]) {
  control.addEventListener("mousedown", (event) => event.preventDefault());
}

canvas.addEventListener("dblclick", (event) => {
  if (local.drawing) {
    finishPolygon();
    return;
  }

  if (local.tool === "select" && removePolygonVertex(pointerWorldPosition(event))) {
    return;
  }

  const hit = local.tool === "select" ? entryUnder(pointerWorldPosition(event)) : undefined;

  if (hit?.kind === "note") {
    editor.open(hit.id);
  }
});

canvas.addEventListener("click", (event) => {
  if (event.button === 0 && !pointer.moved && !pointer.spaceHeld) {
    toolClicks[local.tool]?.(event);
  }
});

canvas.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    const at = pointerCanvasPosition(event);
    zoomAt(view, at.x, at.y, wheelPixels(event));
    scheduleDraw();
  },
  { passive: false },
);

resetZoomButton.addEventListener("click", () => {
  resetZoom(view, canvas.clientWidth / 2, canvas.clientHeight / 2);
  scheduleDraw();
});

snapBox.addEventListener("change", () => {
  local.snapping = snapBox.checked;
});

new ResizeObserver(fitCanvasToLayout).observe(canvas);

installSeam();
selectTool(local.tool);

function showConnectionState(state) {
  local.connection = state;
  showConnection(connectionBanner, resyncingIndicator, state);
}

const streamHandlers = {
  snapshot(snapshot) {
    if (local.synced) {
      undoHistory.supersedeAll();
    }

    local.synced = true;
    applySnapshot(model, snapshot);
    ops.resync(snapshot.seq);
    showRoster(rosterList, rosterCount, model.peers);
    showConnectionState("connected");
    boardChanged();
    nameOnEntry();
  },

  presence(presence) {
    applyPresence(model, presence);
    showRoster(rosterList, rosterCount, model.peers);
  },

  op(event) {
    undoHistory.observe(event, model.objects);
    applyOpEvent(model, event);
    if (event.op.type === "clear") {
      undoHistory.clear();
    }

    if (event.op.type === "add" && selectOnEcho.delete(event.op.object.id)) {
      local.selection = [event.op.object.id];
    }

    ops.acknowledge(event.op.op_id);
    boardChanged();
  },
};

function streamOpened() {
  if (local.connection === "disconnected") {
    showConnectionState("resyncing");
  }
}

let streamAbort = new AbortController();

// A request the server never answered means the connection is lost even if the event stream looks open, so the
// stream is dropped and reopened to resync from a fresh snapshot. Nothing is reopened once the session is refused.
function connectionLost() {
  if (streamAbort === null) {
    return;
  }

  showConnectionState("disconnected");
  streamAbort.abort();
}

// Keeps the event stream open: a stream that ends or fails is reopened with a fresh handshake ([SYNC-6],
// [SYNC-9b]), and the board stays as last known meanwhile. A refused session stops it until the member rejoins.
async function stayConnected() {
  for (let attempt = 0; ; attempt += 1) {
    let opened = false;

    streamAbort = new AbortController();

    try {
      await readEventStream(`${CHAMBER_PATH}/events`, streamHandlers, () => {
        opened = true;
        streamOpened();
      }, streamAbort.signal);
    } catch (error) {
      if (error.status === UNAUTHORIZED) {
        streamAbort = null;
        rejoinOverlay.open();
        return;
      }
    }

    if (opened) {
      attempt = 0;
    }

    showConnectionState("disconnected");
    await new Promise((resume) => setTimeout(resume, RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)]));
  }
}

stayConnected();
