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

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const RECENT_COLORS = 16;
const DEFAULT_PICKER_COLOR = "#000000";

// The popover of the selection: sizes, shape, fill color and label for a lone room or shape, the route picker
// for a lone line ([UI-18]), and the reordering and delete buttons for any selection. `actions` is told what the member changed:
// `size(id, field, value)`, `prop(id, name, value)`, `front()`, `back()` and `remove()`. A swatch row under the color input
// shows the recent colors ([UI-22b]); `colorKey` is the `localStorage` key they are kept under for the chamber ([UI-22c]).
export function createPopover(form, actions, colorKey) {
  const part = (name) => form.querySelector(`[data-part="${name}"]`);
  const fields = {
    w: part("w"),
    h: part("h"),
    shape: part("shape"),
    color: part("color"),
    label: part("label"),
    route: part("route"),
  };
  const swatches = part("recent-colors");
  let current = null;

  function commitSize(field) {
    const object = current;
    const input = fields[field];
    const value = Number(input.value.trim() === "" ? Number.NaN : input.value);

    if (!object || !Number.isFinite(value) || value <= 0) {
      input.value = String(object?.[field] ?? "");
    } else if (value !== object[field]) {
      actions.size(object.id, field, value);
    }
  }

  function commitProp(name, value) {
    const object = current;

    if (object && value !== String(object.props?.[name] ?? "")) {
      actions.prop(object.id, name, value);
    }
  }

  function commitColor(color) {
    const object = current;
    const stored = String(object?.props?.color ?? "").toLowerCase();

    remember(color);

    if (object && color !== stored) {
      actions.prop(object.id, "color", color);
    }
  }

  function remembered() {
    try {
      const colors = JSON.parse(localStorage.getItem(colorKey));

      const valid = Array.isArray(colors) ? colors.filter((color) => HEX_COLOR.test(color)).map((color) => color.toLowerCase()) : [];

      return [...new Set(valid)].slice(0, RECENT_COLORS);
    } catch {
      return [];
    }
  }

  function remember(color) {
    const colors = [color, ...remembered().filter((other) => other !== color)].slice(0, RECENT_COLORS);

    try {
      localStorage.setItem(colorKey, JSON.stringify(colors));
    } catch {
      // Storage unavailable: the colors are simply not kept.
    }

    showSwatches();
  }

  function showSwatches() {
    swatches.replaceChildren(
      ...remembered().map((color) => {
        const item = document.createElement("li");
        const button = document.createElement("button");

        button.type = "button";
        button.textContent = color;
        button.setAttribute("aria-label", color);
        button.style.backgroundColor = color;
        button.style.color = "transparent";
        button.style.width = "1.25em";
        button.style.height = "1.25em";
        button.addEventListener("click", () => {
          fields.color.value = color;
          commitColor(color);
        });
        item.append(button);

        return item;
      }),
    );
  }

  showSwatches();

  form.addEventListener("submit", (event) => event.preventDefault());
  fields.w.addEventListener("change", () => commitSize("w"));
  fields.h.addEventListener("change", () => commitSize("h"));
  fields.shape.addEventListener("change", () => commitProp("shape", fields.shape.value));
  fields.label.addEventListener("change", () => commitProp("label", fields.label.value));
  fields.route.addEventListener("change", () => commitProp("route", fields.route.value));
  fields.color.addEventListener("change", () => commitColor(fields.color.value.toLowerCase()));

  part("front").addEventListener("click", () => actions.front());
  part("back").addEventListener("click", () => actions.back());
  part("delete").addEventListener("click", () => actions.remove());

  // A text field being typed in keeps what the member typed; the others always follow the object.
  function fill(input, value, typed = false) {
    if (!typed || document.activeElement !== input) {
      input.value = value;
    }
  }

  let latest = [];

  form.addEventListener("focusout", () => show(latest));

  // `selected` is the objects selected and shown; the form closes when there are none.
  function show(selected) {
    latest = selected;
    form.hidden = selected.length === 0;

    const [only] = selected.length === 1 ? selected : [];
    const boxed = only?.kind === "room" || only?.kind === "shape" || only?.kind === "feature";
    const line = only?.kind === "line";
    current = boxed || line ? only : null;

    for (const row of form.querySelectorAll("[data-for]")) {
      row.hidden = !(current && row.dataset.for.split(" ").includes(current.kind));
    }

    if (line) {
      fill(fields.route, String(only.props?.route ?? ""));
      fill(fields.label, String(only.props?.label ?? ""), true);
    }

    if (boxed) {
      fill(fields.w, String(only.w), true);
      fill(fields.h, String(only.h), true);
      fill(fields.shape, String(only.props?.shape ?? ""));
      fill(fields.label, String(only.props?.label ?? ""), true);
      fill(fields.color, HEX_COLOR.test(String(only.props?.color)) ? only.props.color.toLowerCase() : DEFAULT_PICKER_COLOR);
    }
  }

  return { show };
}

const MAX_CHAMBER_NAME_LENGTH = 120;

// The chamber name and grid period fields of the top bar. `commit(patch)` is told the `meta` patch of an edit that
// changed one; an invalid or unchanged edit snaps back to the committed value. A field being typed in is left alone.
export function createTopBar(nameField, gridField, commit) {
  let current = { name: "", grid_period: 0 };

  function show(meta) {
    current = meta;

    if (document.activeElement !== nameField) {
      nameField.value = String(meta.name);
    }

    if (document.activeElement !== gridField) {
      gridField.value = String(meta.grid_period);
    }
  }

  function commitName() {
    const name = nameField.value.trim();

    if (name === "" || [...name].length > MAX_CHAMBER_NAME_LENGTH || name === current.name) {
      nameField.value = current.name;
    } else {
      commit({ name });
    }
  }

  function commitGrid() {
    const period = Number(gridField.value.trim() === "" ? Number.NaN : gridField.value);

    if (!Number.isFinite(period) || period <= 0 || period === current.grid_period) {
      gridField.value = String(current.grid_period);
    } else {
      commit({ grid_period: period });
    }
  }

  for (const [field, commitField] of [[nameField, commitName], [gridField, commitGrid]]) {
    field.addEventListener("change", commitField);
    field.addEventListener("blur", () => show(current));
  }

  return { show };
}

// The share panel: the chamber URL, never the obol.
export function createSharePanel(panel, button, url) {
  panel.querySelector("input").value = url;
  button.addEventListener("click", () => (panel.open ? panel.close() : panel.show()));
  panel.querySelector('[data-part="close"]').addEventListener("click", () => panel.close());
}

// The notices of refused changes, each shown until it expires.
export function showNotices(list, notices) {
  list.replaceChildren(
    ...notices.map((notice) => {
      const item = document.createElement("li");
      item.textContent = notice.message;

      return item;
    }),
  );
}

// The state of the event stream: `connected`, `disconnected` while it is down, and `resyncing` from its return
// until the snapshot arrives. Only the last two are shown.
export function showConnection(banner, indicator, state) {
  banner.hidden = state !== "disconnected";
  indicator.hidden = state !== "resyncing";
}

// Clearing the board waits for the member to confirm; `confirmed()` is told when they do.
export function createClearConfirmation(dialog, button, confirmed) {
  button.addEventListener("click", () => dialog.showModal());
  dialog.querySelector('[data-part="cancel"]').addEventListener("click", () => dialog.close());
  dialog.querySelector('[data-part="confirm"]').addEventListener("click", () => {
    dialog.close();
    confirmed();
  });
}

// The name prompt: Enter tells `take(name)` the name typed, which is trimmed and may be empty; Esc dismisses it.
// It stays open until `close()`, so a refusal passed to `refuse(message)` is shown in it.
export function createNamePrompt(dialog, take) {
  const form = dialog.querySelector("form");
  const field = form.querySelector("input");
  const refusal = form.querySelector('[role="alert"]');

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    take(field.value.trim());
  });

  return {
    open(name = "") {
      refusal.hidden = true;
      refusal.textContent = "";

      if (!dialog.open) {
        field.value = name;
        dialog.showModal();
      }

      field.focus();
    },
    refuse(message) {
      refusal.textContent = message;
      refusal.hidden = false;
    },
    close() {
      dialog.close();
    },
  };
}

// The rejoin overlay, laid over the board when the session is no longer accepted; `rejoin()` is told when the
// member chooses to rejoin.
export function createRejoinOverlay(dialog, rejoin) {
  dialog.addEventListener("cancel", (event) => event.preventDefault());
  dialog.querySelector('[data-part="rejoin"]').addEventListener("click", rejoin);

  return {
    open() {
      if (!dialog.open) {
        dialog.showModal();
      }
    },
  };
}
