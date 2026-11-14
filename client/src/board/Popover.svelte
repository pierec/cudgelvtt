<script lang="ts">
  import { defaultColorOf } from "../domain/model";
  import type { BoardObject } from "../domain/wire";
  import type { BoardStore } from "../state/board.svelte";
  import { colorsKey, isHexColor, loadColors, rememberColor } from "../state/colors";
  import { keepsKeyboard, shownValue, typedValue } from "./fields";

  // The popover of the selection: sizes, shape, fill color and label for a lone room or shape, the route picker
  // for a lone line ([UI-18]), and the reordering and delete buttons for any selection. A swatch row under the
  // color input shows the recent colors ([UI-22b]).

  let { store }: { store: BoardStore } = $props();

  const BOXED_KINDS = ["room", "shape", "feature"];
  const DEFAULT_PICKER_COLOR = "#000000";
  const SHAPES = ["rect", "ellipse", "triangle", "hex"];
  const ROUTES = ["straight", "elbow"];

  const colorKey = $derived(colorsKey(store.chamberPath));

  let recentColors = $derived(loadColors(colorKey));
  let colorField: HTMLInputElement;

  const selected = $derived(store.selection.map((id) => store.shown.get(id)).filter((object): object is BoardObject => object !== undefined));
  const only = $derived(selected.length === 1 ? selected[0] : undefined);
  const current = $derived(only && (BOXED_KINDS.includes(only.kind) || only.kind === "line") ? only : undefined);
  const fields = $derived((current?.props ?? {}) as unknown as Record<string, unknown>);

  const defaultColor = $derived(current && current.kind !== "image" ? defaultColorOf(current.kind) : undefined);

  function shownFor(kinds: string): boolean {
    return current !== undefined && kinds.split(" ").includes(current.kind);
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

    if (object && value !== propText(name)) {
      store.commitProps(object.id, { [name]: value });
    }
  }

  function commitColor(color: string): void {
    const object = current;
    const stored = propText("color").toLowerCase();

    recentColors = rememberColor(colorKey, color);

    if (object && color !== stored) {
      store.commitProps(object.id, { color });
    }
  }

  function pickSwatch(color: string): void {
    colorField.value = color;
    commitColor(color);
  }
</script>

<form id="popover" class="dr" aria-label="properties" hidden={selected.length === 0} onsubmit={(event) => event.preventDefault()}>
  <span hidden={!shownFor("room shape")}
    ><label for="popover-w">w</label>
    <input id="popover-w" data-part="w" type="text" inputmode="decimal" size="6" use:typedValue={String(current?.w ?? "")} onchange={(event) => commitSize("w", event.currentTarget)} /></span
  >
  <span hidden={!shownFor("room shape")}
    ><label for="popover-h">h</label>
    <input id="popover-h" data-part="h" type="text" inputmode="decimal" size="6" use:typedValue={String(current?.h ?? "")} onchange={(event) => commitSize("h", event.currentTarget)} /></span
  >
  <span hidden={!shownFor("room shape")}
    ><select data-part="shape" aria-label="shape" use:shownValue={propText("shape")} onchange={(event) => commitProp("shape", event.currentTarget.value)}>
      {#each SHAPES as shape (shape)}
        <option value={shape}>{shape}</option>
      {/each}
    </select></span
  >
  <div hidden={!shownFor("room shape feature")}>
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
  <span hidden={!shownFor("room shape feature line")}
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
  <button type="button" data-part="front" use:keepsKeyboard onclick={() => store.reorderSelection(true)}>front</button>
  <button type="button" data-part="back" use:keepsKeyboard onclick={() => store.reorderSelection(false)}>back</button>
  <button type="button" data-part="delete" use:keepsKeyboard onclick={() => store.deleteSelection()}>delete</button>
</form>
