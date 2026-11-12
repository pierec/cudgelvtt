import { createClearConfirmation, createNamePrompt, createNoteEditor, createPopover, createRejoinOverlay, createSharePanel, createTopBar, showConnection, showNotices, showRoster } from "./dom.js";
import { applyOpEvent, applyPresence, applySnapshot, byZThenId, createModel, createPreview, doorPoint, doorSlide, doorSpotAt, doorsWithAdded, doorsWithMoved, dropPatch, endpointAt, gesturePatch, gridPoint, gridResizePatch, hasArea, isResizable, newBox, newCorridor, newImage, newNote, ownName, pendingPlacement, positionAt, previewedObjects, reframed, resizePatch, sameCorridorPoint, worldAnchor } from "./model.js";
import { DOOR_REACH, HANDLE_REACH, WALL_REACH, doorAt, buildRenderList, createImageCache, createView, draw, entryAt, handleAt, noteMeasurer, panBy, resetZoom, screenToWorld, worldToScreen, zoomAt } from "./renderer.js";
import { createOpQueue, newId, postName, readEventStream } from "./sync.js";

const TOOLS = ["select", "pan", "room", "shape", "corridor", "note", "door", "image"];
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

const NAME_REFUSAL_MESSAGES = {
  name_taken: "Someone here already goes by that name.",
  invalid_display_name: "Enter a name of 1 to 40 characters.",
};
const GENERIC_NAME_REFUSAL = "Could not take that name. Try again.";

const canvas = document.querySelector("canvas");
const context = canvas.getContext("2d");
const resetZoomButton = document.getElementById("reset-zoom");
const snapBox = document.getElementById("snap");
const toolButtons = [...document.querySelectorAll("button[data-tool]")];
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

const editor = createNoteEditor({ canvas, view, shown: () => local.shown, commit: commitNoteText });
const popover = createPopover(document.getElementById("popover"), {
  size: commitSize,
  prop: commitProp,
  front: () => reorderSelection(true),
  back: () => reorderSelection(false),
  remove: deleteSelection,
});

// What this client alone holds: none of it is board state.
const local = {
  tool: "select",
  selection: [],
  snapping: true,
  notices: [],
  history: { undo: [], redo: [] },
  previews: [],
  drawing: null,
  ghost: null,
  shown: model.objects,
  renderList: [],
  connection: "connecting",
  handledLostSoul: "",
  naming: false,
};

const images = createImageCache(`${CHAMBER_PATH}/img`, () => scheduleDraw());

let drawScheduled = false;

function scheduleDraw() {
  if (drawScheduled) {
    return;
  }

  drawScheduled = true;
  requestAnimationFrame(() => {
    drawScheduled = false;
    draw(context, devicePixelRatio, view, local.renderList, local.shown, local.selection, local.ghost, images);
    editor.follow();
    popover.show(selectedObjects());
  });
}

function showBoard() {
  topBar.show(model.meta);
  local.shown = previewedObjects(model.objects, local.previews);
  local.renderList = buildRenderList(local.shown, measureNote, model.meta.grid_period);
  local.selection = local.selection.filter((id) => local.shown.has(id));
  scheduleDraw();
}

// The board changed under whatever gesture is in progress, which may have to restate its preview.
function boardChanged() {
  showBoard();

  if (pointer.gesture?.reshow || local.drawing) {
    pointer.gesture?.reshow?.();
    restateDrawing();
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
  finishCorridor();
  local.tool = tool;
  local.ghost = null;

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

// The resize handle of the one selected object that lies under a point, if any.
function handleUnder(point) {
  const entry = local.selection.length === 1 ? local.renderList.find((candidate) => candidate.id === local.selection[0]) : undefined;
  const object = entry && local.shown.get(entry.id);
  if (!object || !isResizable(object)) {
    return null;
  }

  const corner = handleAt(entry, point, HANDLE_REACH / view.zoom);

  return corner < 0 ? null : { object, corner, at: entry.corners[corner] };
}

function clickToSelect(event) {
  const point = pointerWorldPosition(event);

  if (!handleUnder(point)) {
    selectAt(point, event.shiftKey);
  }
}

// The room and door of the topmost room with a door under a world point.
function doorUnder(point) {
  const reach = DOOR_REACH / view.zoom;

  for (const entry of [...local.renderList].reverse()) {
    const door = entry.kind === "room" ? doorAt(entry, point, reach) : undefined;

    if (door) {
      return { room: local.shown.get(entry.id), door };
    }
  }

  return undefined;
}

function doorSpotUnder(point) {
  return doorSpotAt(local.shown, point, WALL_REACH / view.zoom, gestureGrid());
}

function clickDoorTool(event) {
  const point = pointerWorldPosition(event);
  const hit = doorUnder(point);

  if (hit) {
    const doors = hit.room.props.doors ?? [];
    commitProps(hit.room.id, { doors: doors.filter((candidate) => candidate.n !== hit.door.n) });
    return;
  }

  const spot = doorSpotUnder(point);
  if (spot) {
    const room = local.shown.get(spot.room);
    commitProps(room.id, { doors: doorsWithAdded(room.props.doors ?? [], spot.side, spot.t) });
  }
}

// The door a click would add shows as a ghost while the door tool is hovering ([UI-6c]).
function hoverGhost(event) {
  const ghost = ghostDoorAt(pointerWorldPosition(event));
  if (sameGhost(local.ghost, ghost)) return;

  local.ghost = ghost;
  scheduleDraw();
}

function ghostDoorAt(point) {
  if (local.tool !== "door" || pointer.gesture || doorUnder(point)) return null;

  const spot = doorSpotUnder(point);
  return spot && { room: spot.room, x: spot.x, y: spot.y };
}

function sameGhost(a, b) {
  return a === b || (a && b && a.room === b.room && a.x === b.x && a.y === b.y);
}

// The corridor being drawn, one point per click ([UI-3]), shows as it would be added until it is finished.
function clickCorridorTool(event) {
  const clicked = pointerWorldPosition(event);

  if (!local.drawing) {
    local.drawing = { id: newId(), clicks: [], grid: gestureGrid(), reach: model.meta.grid_period, preview: createPreview() };
    local.previews.push(local.drawing.preview);
  }

  const clicks = local.drawing.clicks;
  const last = clicks[clicks.length - 1];
  if (last && Math.hypot(clicked.x - last.x, clicked.y - last.y) <= HANDLE_REACH / view.zoom) {
    return;
  }

  clicks.push(clicked);
  restateDrawing();
  showBoard();
}

function restateDrawing() {
  const drawing = local.drawing;

  if (drawing) {
    drawing.preview.adds.set(drawing.id, newCorridor(drawing.id, drawing.clicks, local.shown, drawing.reach, drawing.grid));
  }
}

// Esc or a double-click on the last placed point ends the corridor as one `add` ([UI-3], [UI-3b]); one with a
// single point is dropped.
function finishCorridor() {
  const drawing = local.drawing;
  if (!drawing) {
    return;
  }

  restateDrawing();
  local.drawing = null;

  if (drawing.clicks.length >= 2) {
    drawing.preview.awaiting.add(ops.submit({ type: "add", object: drawing.preview.adds.get(drawing.id) }));
  }

  dropSettledPreviews();
  boardChanged();
}

const toolClicks = {
  select: clickToSelect,
  door: clickDoorTool,
  corridor: clickCorridorTool,
  note: (event) => placeNote(pointerWorldPosition(event)),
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

// The endpoint of the one selected corridor that lies under a point, if any.
function endpointUnder(point) {
  const entry = local.selection.length === 1 ? local.renderList.find((candidate) => candidate.id === local.selection[0]) : undefined;
  const corridor = entry && local.shown.get(entry.id);
  if (corridor?.kind !== "corridor") {
    return null;
  }

  const reach = HANDLE_REACH / view.zoom;
  const ends = [
    { last: false, at: entry.points[0] },
    { last: true, at: entry.points[entry.points.length - 1] },
  ].map((end) => ({ ...end, distance: Math.hypot(end.at.x - point.x, end.at.y - point.y) }));
  const nearest = ends.sort((a, b) => a.distance - b.distance)[0];

  return nearest.distance <= reach ? { corridor, last: nearest.last, at: nearest.at } : null;
}

// Dragging an endpoint of the selected corridor attaches it to a door or wall it is released near, or leaves it Free
// where it is dropped ([CORR-5], [CORR-5c], [CORR-7]).
function endpointGesture(event) {
  const endpoint = endpointUnder(pointerWorldPosition(event));
  if (!endpoint) {
    return null;
  }

  const grid = gestureGrid();
  const reach = model.meta.grid_period;

  function draggedTo(basis, carried) {
    const points = basis.props.points;
    const index = endpoint.last ? points.length - 1 : 0;
    const point = endpointAt(basis, carried, local.shown, reach, grid);

    if (sameCorridorPoint(point, points[index])) {
      return { props: basis.props };
    }

    return { props: { ...basis.props, points: points.map((each, at) => (at === index ? point : each)) } };
  }

  return editGesture(event, endpoint.corridor, endpoint.at, ["props"], draggedTo);
}

function moveGesture(event) {
  const object = local.shown.get(entryAt(local.renderList, pointerWorldPosition(event))?.id);
  if (!object) {
    return null;
  }

  const grid = gestureGrid();
  const movedTo = (basis, anchor) => positionAt(basis, anchor, local.shown, grid);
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

  return editGesture(event, object, at, ["x", "y", "w", "h"], resizedTo);
}

// Dragging a door slides it along its room's outline, across corners ([ROOM-12b]).
function doorGesture(event) {
  const hit = doorUnder(pointerWorldPosition(event));
  if (!hit) {
    return null;
  }

  const { room, door } = hit;
  const grid = gestureGrid();

  function slidTo(basis, carried) {
    const slide = doorSlide(basis, local.shown, carried, grid);
    const doors = basis.props.doors ?? [];
    const current = doors.find((candidate) => candidate.n === door.n);
    if (slide.side === current?.side && slide.t === current?.t) {
      return { props: basis.props };
    }

    return { props: { ...basis.props, doors: doorsWithMoved(doors, door.n, slide.side, slide.t) } };
  }

  return editGesture(event, room, doorPoint(room, local.shown, door), ["props"], slidTo);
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

const toolGestures = {
  select: (event) => resizeGesture(event) ?? endpointGesture(event) ?? moveGesture(event),
  pan: panGesture,
  door: doorGesture,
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
  hoverGhost(event);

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

  const opIds = issued.map((op) => ops.submit(op));

  if (preview) {
    preview.awaiting = new Set(opIds);
    dropSettledPreviews();
  }

  showBoard();
}

// A preview outlives its gesture until every op the gesture issued is echoed or refused ([SYNC-7b]). A corridor
// being drawn keeps its preview from its first click until it is finished.
function dropSettledPreviews() {
  const live = [pointer.gesture?.preview, local.drawing?.preview];
  const kept = local.previews.filter((preview) => preview.awaiting.size > 0 || live.includes(preview));
  const dropped = kept.length < local.previews.length;

  local.previews = kept;

  return dropped;
}

// Every refused op or upload leaves a notice for a while ([UI-11], [MEM-2]); a refused session also opens the
// rejoin overlay over the board ([CHAM-6b]).
function refused(code) {
  const notice = { code, message: REFUSAL_MESSAGES[code] ?? `The change was refused: ${code}.` };

  local.notices = [...local.notices, notice];
  showNotices(noticeList, local.notices);

  setTimeout(() => {
    local.notices = local.notices.filter((shown) => shown !== notice);
    showNotices(noticeList, local.notices);
  }, NOTICE_MS);

  if (code === SESSION_REFUSAL) {
    rejoinOverlay.open();
  }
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

function opSettled(op, { refusal, unsent }) {
  if (refusal !== null) {
    refused(refusal);
  } else if (unsent) {
    connectionLost();
  }

  if (op.type === "delete") {
    pendingDeletes.delete(op.id);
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
  } else if (event.key === "Escape" && local.drawing) {
    event.preventDefault();
    finishCorridor();
  } else if (event.key === "Delete" && !event.repeat && !matches(event.target, TEXT_ENTRY)) {
    deleteSelection();
  }
}

function onKeyUp(event) {
  if (event.code === "Space") {
    onSpace(event, false);
  }
}

// Sends an op and shows its effect until it is echoed or refused, as a gesture's preview does.
function submitPreviewed(op, preview) {
  preview.awaiting.add(ops.submit(op));
  local.previews.push(preview);
  boardChanged();
}

function placeNote(clicked) {
  const at = gridPoint(clicked, gestureGrid());
  const note = newNote(newId(), at.x, at.y);
  const placed = { ...note, ...dropPatch(note, at, local.shown) };
  const preview = createPreview();

  preview.adds.set(placed.id, placed);
  submitPreviewed({ type: "add", object: placed }, preview);
  editor.open(placed.id);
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

async function placeImage(file, dropped) {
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
}

function onDragOver(event) {
  event.preventDefault();
}

function onDrop(event) {
  event.preventDefault();

  const file = [...(event.dataTransfer?.files ?? [])].find((candidate) => candidate.type.startsWith("image/"));
  if (file) {
    placeImage(file, pointerWorldPosition(event));
  }
}

function commitProps(id, change) {
  const object = local.shown.get(id);
  const props = { ...object.props, ...change };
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
    ops.submit({ type: "delete", id });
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
    get ghostDoor() {
      return local.ghost && { ...local.ghost };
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
canvas.addEventListener("pointerleave", () => {
  local.ghost = null;
  scheduleDraw();
});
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

for (const control of [resetZoomButton, snapBox.closest("label"), ...toolButtons, ...popoverButtons]) {
  control.addEventListener("mousedown", (event) => event.preventDefault());
}

canvas.addEventListener("dblclick", (event) => {
  if (local.drawing) {
    finishCorridor();
    return;
  }

  const hit = local.tool === "select" ? entryAt(local.renderList, pointerWorldPosition(event)) : undefined;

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
    applyOpEvent(model, event);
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
