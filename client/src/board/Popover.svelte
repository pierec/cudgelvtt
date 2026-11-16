<script lang="ts">
  import { defaultColorOf, defaultStyleOf, shapePatch } from "../domain/model";
  import type { BoardObject } from "../domain/wire";
  import type { BoardStore } from "../state/board.svelte";
  import { colorsKey, isHexColor, loadColors, rememberColor } from "../state/colors";
  import { keepsKeyboard, shownValue, typedValue } from "./fields";

  // While a placing tool is active the popover shows that tool's options, whatever is selected ([UI-33]); otherwise
  // it is the popover of the selection: sizes, shape, fill color and label for a lone room or POI, a `point` POI
  // having no size ([UI-2b]), the label for a lone image ([UI-29]), the route picker for a lone line ([UI-18]), the
  // wrap checkbox and the read button for a lone note ([UI-41], [UI-40]), and the reordering and delete buttons for any selection. A swatch row
  // under the color input shows the recent colors ([UI-22b]).

  let { store }: { store: BoardStore } = $props();

  const BOXED_KINDS = ["room", "poi"];
  const DEFAULT_PICKER_COLOR = "#000000";
  const POLYGON = { value: "poly", text: "polygon" };
  const SHAPES: Record<string, readonly { value: string; text: string }[]> = {
    room: [{ value: "rect", text: "rect" }, { value: "ellipse", text: "ellipse" }, POLYGON],
    poi: [{ value: "point", text: "point" }, { value: "rect", text: "rect" }, POLYGON],
  };
  const ROUTES = ["straight", "elbow"];
  const TOOL_KINDS = ["room", "poi", "line"] as const;

  const colorKey = $derived(colorsKey(store.chamberPath));

  let recentColors = $derived(loadColors(colorKey));
  let colorField: HTMLInputElement;

  const selected = $derived(store.selection.map((id) => store.shown.get(id)).filter((object): object is BoardObject => object !== undefined));
  const only = $derived(selected.length === 1 ? selected[0] : undefined);
  const current = $derived(only && (BOXED_KINDS.includes(only.kind) || only.kind === "line" || only.kind === "image") ? only : undefined);
  const toolKind = $derived(TOOL_KINDS.find((kind) => kind === store.tool));
  const note = $derived(only?.kind === "note" && !toolKind ? only : undefined);
  const shownKind = $derived(toolKind ?? current?.kind);
  const fields = $derived(
    (toolKind ? { ...defaultStyleOf(toolKind), ...store.toolStyles[toolKind] } : (current?.props ?? {})) as unknown as Record<string, unknown>,
  );

  const defaultColor = $derived(shownKind && shownKind !== "image" ? defaultColorOf(shownKind) : undefined);
  const shapes = $derived(SHAPES[shownKind ?? ""] ?? []);
  const sized = $derived(current !== undefined && BOXED_KINDS.includes(current.kind) && !toolKind && propText("shape") !== "point");

  function shownFor(kinds: string, objectOnly = false): boolean {
    return shownKind !== undefined && !(objectOnly && toolKind) && kinds.split(" ").includes(shownKind);
  }

  function propText(name: string): string {
    return String(fields[name] ?? "");
  }

  function commitSize(field: "w" | "h", input: HTMLInputElement): void {
    const object = current;
    const value = Number(input.value.trim() === "" ? Number.NaN : input.value);

    if (!object || !Number.isFinite(value) || value <= 0) {
      input.value = String(object?.[field] ?? "");
    } else if (value !== object[field]) {
      store.commitSize(object.id, field, value);
    }
  }

  function commitProp(name: string, value: string): void {
    const object = current;

    if (toolKind) {
      store.setToolStyle(toolKind, { [name]: value });
    } else if (object && value !== propText(name)) {
      store.commitProps(object.id, { [name]: value });
    }
  }

  function commitShape(value: string): void {
    const object = current;

    if (toolKind) {
      store.setToolStyle(toolKind, { shape: value });
    } else if (object && value !== propText("shape")) {
      store.submitPatch(object, shapePatch(object, value, store.model.meta.grid_period));
    }
  }

  function commitColor(color: string): void {
    const object = current;
    const stored = propText("color").toLowerCase();

    recentColors = rememberColor(colorKey, color);

    if (toolKind) {
      store.setToolStyle(toolKind, { color });
    } else if (object && color !== stored) {
      store.commitProps(object.id, { color });
    }
  }

  function commitWrap(wrap: boolean): void {
    if (note && wrap !== note.props.wrap) {
      store.commitProps(note.id, { wrap });
    }
  }

  function pickSwatch(color: string): void {
    colorField.value = color;
    commitColor(color);
  }
</script>

<form id="popover" class="dr" aria-label="properties" hidden={!toolKind && selected.length === 0} onsubmit={(event) => event.preventDefault()}>
  <span hidden={!sized}
    ><label for="popover-w">w</label>
    <input id="popover-w" data-part="w" type="text" inputmode="decimal" size="6" use:typedValue={String(current?.w ?? "")} onchange={(event) => commitSize("w", event.currentTarget)} /></span
  >
  <span hidden={!sized}
    ><label for="popover-h">h</label>
    <input id="popover-h" data-part="h" type="text" inputmode="decimal" size="6" use:typedValue={String(current?.h ?? "")} onchange={(event) => commitSize("h", event.currentTarget)} /></span
  >
  <span hidden={!shownFor("room poi")}
    >{#key shapes}<select data-part="shape" aria-label="shape" use:shownValue={propText("shape")} onchange={(event) => commitShape(event.currentTarget.value)}>
        {#each shapes as shape (shape.value)}
          <option value={shape.value}>{shape.text}</option>
        {/each}
      </select>{/key}</span
  >
  <div hidden={!shownFor("room poi")}>
    <label for="popover-color">color</label>
    <input
      bind:this={colorField}
      id="popover-color"
      data-part="color"
      type="color"
      use:shownValue={isHexColor(fields.color) ? fields.color.toLowerCase() : DEFAULT_PICKER_COLOR}
      onchange={(event) => commitColor(event.currentTarget.value.toLowerCase())}
    />
    {#if defaultColor}
      <button type="button" class="swatch" data-part="default-color" aria-label="default color" style:background-color={defaultColor} onclick={() => pickSwatch(defaultColor)}>default color</button>
    {/if}
    <ul data-part="recent-colors" aria-label="recent colors">
      {#each recentColors as color (color)}
        <li><button type="button" class="swatch" aria-label={color} style:background-color={color} onclick={() => pickSwatch(color)}>{color}</button></li>
      {/each}
    </ul>
  </div>
  <span hidden={!shownFor("room poi line image", true)}
    ><label for="popover-label">label</label>
    <input id="popover-label" data-part="label" type="text" use:typedValue={propText("label")} onchange={(event) => commitProp("label", event.currentTarget.value)} /></span
  >
  <span hidden={!shownFor("line")}
    ><select data-part="route" aria-label="route" use:shownValue={propText("route")} onchange={(event) => commitProp("route", event.currentTarget.value)}>
      {#each ROUTES as route (route)}
        <option value={route}>{route}</option>
      {/each}
    </select></span
  >
  <span hidden={!note}
    ><input id="popover-wrap" data-part="wrap" type="checkbox" checked={note?.props.wrap ?? false} onchange={(event) => commitWrap(event.currentTarget.checked)} />
    <label for="popover-wrap">wrap</label></span
  >
  <button type="button" data-part="read" hidden={!note} use:keepsKeyboard onclick={() => note && store.openReadingView(note.id)}>read</button>
  <button type="button" data-part="front" hidden={toolKind !== undefined} use:keepsKeyboard onclick={() => store.reorderSelection(true)}>front</button>
  <button type="button" data-part="back" hidden={toolKind !== undefined} use:keepsKeyboard onclick={() => store.reorderSelection(false)}>back</button>
  <button type="button" data-part="delete" hidden={toolKind !== undefined} use:keepsKeyboard onclick={() => store.deleteSelection()}>delete</button>
</form>
