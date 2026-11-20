<script lang="ts">
  import { LINE_DASHES, LINE_WEIGHTS } from "../domain/lines";
  import { LINE_WEIGHT_PIXELS } from "../render/style";
  import { defaultColorOf, defaultStyleOf, shapePatch } from "../domain/model";
  import type { BoardObject } from "../domain/wire";
  import type { BoardStore } from "../state/board.svelte";
  import { colorGroupOf, colorsKey, isHexColor, loadColors, presetsOf, rememberColor, swatchColors } from "../state/colors";
  import { keepsKeyboard, shownValue, typedValue } from "./fields";

  // While a placing tool is active the popover shows that tool's options, whatever is selected ([UI-33]); otherwise
  // it is the popover of the selection: sizes, shape, fill color and label for a lone room or POI, a `point` POI
  // having no size ([UI-2b]), the label for a lone image ([UI-29]), weight, dash, color and label for a lone line
  // ([UI-56], [UI-57], [UI-58]), and the reordering and delete buttons for any selection. A note's text and wrap live
  // on its own page ([UI-42], [UI-46g]); a swatch row under the color input shows the committed colors of its group
  // followed by its presets: pastels for rooms and POIs, inks for lines ([UI-22b], [UI-22e], [UI-47], [UI-47e]).

  let { store }: { store: BoardStore } = $props();

  const BOXED_KINDS = ["room", "poi"];
  const DEFAULT_PICKER_COLOR = "#000000";
  const POLYGON = { value: "poly", text: "polygon" };
  const SHAPES: Record<string, readonly { value: string; text: string }[]> = {
    room: [{ value: "rect", text: "rect" }, { value: "ellipse", text: "ellipse" }, POLYGON],
    poi: [{ value: "point", text: "point" }, { value: "rect", text: "rect" }, POLYGON],
  };
  // Each weight's and dash's sample, drawn as the board draws it, in a 28 × 10 box.
  const DASH_SAMPLE: Record<string, { dash: string; cap: "butt" | "round"; width: number }> = {
    solid: { dash: "none", cap: "round", width: 1.5 },
    dashed: { dash: "7 5", cap: "butt", width: 1.5 },
    dotted: { dash: "0 6", cap: "round", width: 2 },
  };
  const TOOL_KINDS = ["room", "poi", "line"] as const;

  let colorField: HTMLInputElement;

  const selected = $derived(store.selection.map((id) => store.shown.get(id)).filter((object): object is BoardObject => object !== undefined));
  const only = $derived(selected.length === 1 ? selected[0] : undefined);
  const current = $derived(only && (BOXED_KINDS.includes(only.kind) || only.kind === "line" || only.kind === "image") ? only : undefined);
  const toolKind = $derived(TOOL_KINDS.find((kind) => kind === store.tool));
  const shownKind = $derived(toolKind ?? current?.kind);
  const fields = $derived(
    (toolKind ? { ...defaultStyleOf(toolKind), ...store.toolStyles[toolKind] } : (current?.props ?? {})) as unknown as Record<string, unknown>,
  );

  const colorGroup = $derived(colorGroupOf(shownKind ?? ""));
  const presets = $derived(presetsOf(colorGroup));
  const colorKey = $derived(colorsKey(store.chamberPath, colorGroup));

  let committedColors = $derived(loadColors(colorKey));
  let swatches = $derived(swatchColors(committedColors, presets));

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

    committedColors = rememberColor(colorKey, color, presets);

    if (toolKind) {
      store.setToolStyle(toolKind, { color });
    } else if (object && color !== stored) {
      store.commitProps(object.id, { color });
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
  <div hidden={!shownFor("room poi line")}>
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
      {#each swatches as color (color)}
        <li><button type="button" class="swatch" aria-label={color} style:background-color={color} onclick={() => pickSwatch(color)}>{color}</button></li>
      {/each}
    </ul>
  </div>
  <span hidden={!shownFor("room poi line image", true)}
    ><label for="popover-label">label</label>
    <input id="popover-label" data-part="label" type="text" use:typedValue={propText("label")} onchange={(event) => commitProp("label", event.currentTarget.value)} /></span
  >
  <div hidden={!shownFor("line")} class="line-style" role="group" aria-label="weight" data-part="weight">
    {#each LINE_WEIGHTS as weight (weight)}
      <button type="button" class="sample" aria-label={weight} title={weight} aria-pressed={propText("weight") === weight ? "true" : "false"} use:keepsKeyboard onclick={() => commitProp("weight", weight)}>
        <svg viewBox="0 0 28 10" width="28" height="10" aria-hidden="true"><line x1="2" y1="5" x2="26" y2="5" stroke-width={LINE_WEIGHT_PIXELS[weight]} /></svg>
      </button>
    {/each}
  </div>
  <div hidden={!shownFor("line")} class="line-style" role="group" aria-label="dash" data-part="dash">
    {#each LINE_DASHES as dash (dash)}
      <button type="button" class="sample" aria-label={dash} title={dash} aria-pressed={propText("dash") === dash ? "true" : "false"} use:keepsKeyboard onclick={() => commitProp("dash", dash)}>
        <svg viewBox="0 0 28 10" width="28" height="10" aria-hidden="true"
          ><line x1="2" y1="5" x2="26" y2="5" stroke-width={DASH_SAMPLE[dash]?.width} stroke-dasharray={DASH_SAMPLE[dash]?.dash} stroke-linecap={DASH_SAMPLE[dash]?.cap} /></svg
        >
      </button>
    {/each}
  </div>
  <div data-part="actions" hidden={toolKind !== undefined}>
    <button type="button" data-part="front" use:keepsKeyboard onclick={() => store.reorderSelection(true)}>front</button>
    <button type="button" data-part="back" use:keepsKeyboard onclick={() => store.reorderSelection(false)}>back</button>
    <button type="button" data-part="delete" use:keepsKeyboard onclick={() => store.deleteSelection()}>delete</button>
  </div>
</form>
