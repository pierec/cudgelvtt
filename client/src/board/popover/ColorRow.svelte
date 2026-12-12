<script lang="ts">
  import { defaultColorOf } from "../../domain/model";
  import { colorGroupOf, colorsKey, isHexColor, loadColors, presetsOf, rememberColor, swatchColors } from "../../state/colors";
  import type { Chamber } from "../../state/chamber.svelte";
  import type { Inspected } from "../../state/inspected";
  import { shownValue } from "../fields";
  import { showsRow } from "../inspector";

  // The color input, the kind's default, and a swatch row of the committed colors of its group followed by its
  // presets: pastels for rooms and POIs, inks for lines and frames ([UI-22b], [UI-22e], [UI-47], [UI-47e]).

  let { inspected, storage, chamberPath }: { inspected: Inspected | undefined; storage: Chamber["storage"]; chamberPath: string } = $props();

  const DEFAULT_PICKER_COLOR = "#000000";

  let colorField: HTMLInputElement;

  const kind = $derived(inspected?.kind);
  const colorGroup = $derived(colorGroupOf(kind ?? ""));
  const presets = $derived(presetsOf(colorGroup));
  const colorKey = $derived(colorsKey(chamberPath, colorGroup));

  let committedColors = $derived(loadColors(storage, colorKey));
  let swatches = $derived(swatchColors(committedColors, presets));

  const defaultColor = $derived(kind && kind !== "image" ? defaultColorOf(kind) : undefined);
  const colorName = $derived(kind === "line" || kind === "frame" ? "ink" : "fill");

  function commit(color: string): void {
    committedColors = rememberColor(storage, colorKey, color, presets);
    inspected?.set("color", color);
  }

  function pickSwatch(color: string): void {
    colorField.value = color;
    commit(color);
  }
</script>

<div class="inspector-row" hidden={!showsRow("color", inspected)}>
  <span class="inspector-label">{colorName}</span>
  <div class="inspector-color">
    <span class="inspector-pick">
      <input
        bind:this={colorField}
        id="popover-color"
        data-part="color"
        type="color"
        aria-label="color"
        use:shownValue={isHexColor(inspected?.fields.color) ? inspected.fields.color.toLowerCase() : DEFAULT_PICKER_COLOR}
        onchange={(event) => commit(event.currentTarget.value.toLowerCase())}
      />
      {#if defaultColor}
        <button type="button" class="swatch" data-part="default-color" aria-label="default color" title="default color" style:background-color={defaultColor} onclick={() => pickSwatch(defaultColor)}>default color</button>
        <span class="inspector-hint" aria-hidden="true">default</span>
      {/if}
    </span>
    <ul data-part="recent-colors" aria-label="recent colors">
      {#each swatches as color (color)}
        <li><button type="button" class="swatch" aria-label={color} title={color} style:background-color={color} onclick={() => pickSwatch(color)}>{color}</button></li>
      {/each}
    </ul>
  </div>
</div>
