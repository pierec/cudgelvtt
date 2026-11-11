// The DOM widgets around the canvas: the note editor laid over the note it edits, the roster and the label popover.
// Member-supplied values reach the page only through textContent, value, and individual style properties
// assigned a number or a color; none is read as markup, and none is set through a shorthand that accepts a URL ([UI-12]).

import { worldAnchor } from "./model.js";
import { DEFAULT_NOTE_SIZE, FALLBACK_FILL, LINE_HEIGHT_RATIO, NOTE_PADDING, SELECTION_COLOR, worldToScreen } from "./renderer.js";

// `shown()` is the objects on display and `commit(id, text)` is told the text of an edit that changed it.
export function createNoteEditor({ canvas, view, shown, commit }) {
  let session = null;

  function open(id) {
    const object = shown().get(id);
    if (!object || session?.id === id) {
      return;
    }

    finish();

    const box = document.createElement("textarea");
    box.setAttribute("aria-label", "note text");
    box.value = String(object.props?.text ?? "");
    Object.assign(box.style, {
      position: "fixed",
      boxSizing: "border-box",
      border: `1px solid ${SELECTION_COLOR}`,
      margin: "0",
      resize: "none",
      overflow: "hidden",
      fontFamily: "sans-serif",
      lineHeight: String(LINE_HEIGHT_RATIO),
      transformOrigin: "center",
    });

    box.addEventListener("blur", finish);
    box.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finish();
      }
    });

    session = { id, box, original: box.value };
    document.body.append(box);
    follow();

    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }

  function close() {
    const ended = session;
    session = null;
    ended?.box.remove();

    return ended;
  }

  // Ends the edit; an edit that changed the text is committed, one whose note is gone is dropped.
  function finish() {
    if (!session) {
      return;
    }

    const { id, box, original } = session;
    const text = box.value;
    const present = shown().has(id);

    close();

    if (present && text !== original) {
      commit(id, text);
    }
  }

  // Keeps the box over its note through pans, zooms, moves and resizes; closes it when the note is gone.
  function follow() {
    if (!session) {
      return;
    }

    const object = shown().get(session.id);
    if (!object) {
      close();
      return;
    }

    const anchor = worldAnchor(object, shown());
    const middle = worldToScreen(view, anchor.x + object.w / 2, anchor.y + object.h / 2);
    const bounds = canvas.getBoundingClientRect();
    const { style } = session.box;

    style.width = `${object.w * view.zoom}px`;
    style.height = `${object.h * view.zoom}px`;
    style.left = `${bounds.left + middle.x - (object.w * view.zoom) / 2}px`;
    style.top = `${bounds.top + middle.y - (object.h * view.zoom) / 2}px`;
    style.padding = `${NOTE_PADDING * view.zoom}px`;
    style.fontSize = `${(Number(object.props?.size) || DEFAULT_NOTE_SIZE) * view.zoom}px`;
    style.backgroundColor = object.props?.color || FALLBACK_FILL;
    style.transform = `rotate(${Number(object.rot) || 0}deg)`;
  }

  return { open, finish, follow };
}

export function showRoster(list, count, peers) {
  list.replaceChildren(
    ...peers.map((peer) => {
      const item = document.createElement("li");
      item.textContent = peer.name;

      return item;
    }),
  );

  count.textContent = `${peers.length} connected`;
}

// Shows the label of the selected room and calls `commit(id, label)` when the member changes it.
export function createLabelPopover(form, input, commit) {
  let shownFor = null;

  form.addEventListener("submit", (event) => event.preventDefault());
  input.addEventListener("change", () => {
    if (shownFor) {
      commit(shownFor, input.value);
    }
  });

  return {
    show(object) {
      form.hidden = !object;
      shownFor = object ? object.id : null;

      if (object && document.activeElement !== input) {
        input.value = String(object.props?.label ?? "");
      }
    },
  };
}
