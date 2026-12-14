<script lang="ts">
  import { propText } from "../../state/inspected";
  import type { Inspected, SizeField } from "../../state/inspected";
  import { shownValue, typedValue } from "../fields";
  import { showsSize } from "../inspector";
  import ScaleGlyph from "../ScaleGlyph.svelte";

  // The box of a room or POI, the hex tool's orientation, and the size of the hex tool or a selected hex, as amounts
  // in the unit named beside them ([SCALE-21]), and under the hex tool's size what one hex step is worth ([SCALE-24]).
  // A size the target cannot take snaps back.

  let { inspected }: { inspected: Inspected | undefined } = $props();

  function commit(field: SizeField, input: HTMLInputElement): void {
    if (inspected && !inspected.resize(field, Number(input.value))) {
      input.value = inspected.size[field];
    }
  }
</script>

<div class="inspector-row" hidden={!showsSize(inspected)}>
  <span class="inspector-label">size</span>
  {#key inspected?.target}<span class="inspector-size"
    ><label for="popover-w">w</label>
    <input id="popover-w" data-part="w" type="text" inputmode="decimal" size="6" use:typedValue={inspected?.size.w ?? ""} onchange={(event) => commit("w", event.currentTarget)} />
    <label for="popover-h">h</label>
    <input id="popover-h" data-part="h" type="text" inputmode="decimal" size="6" use:typedValue={inspected?.size.h ?? ""} onchange={(event) => commit("h", event.currentTarget)} />
    <span class="inspector-unit">{inspected?.unit}</span></span
  >{/key}
</div>
{#if inspected?.kind === "hex"}
  {#if inspected.placing}
    <div class="inspector-row inspector-orientation">
      <label class="inspector-label" for="popover-orientation">orientation</label>
      <select id="popover-orientation" data-part="orientation" use:shownValue={propText(inspected, "orientation")} onchange={(event) => inspected.set("orientation", event.currentTarget.value)}>
        <option value="flat">flat-top</option>
        <option value="pointy">pointy-top</option>
      </select>
    </div>
  {/if}
  <div class="inspector-row">
    <label class="inspector-label" for="popover-hex-size">size</label>
    {#key inspected.target}<span class="inspector-size"
      ><input id="popover-hex-size" data-part="size" type="text" inputmode="decimal" size="6" use:typedValue={inspected.size.size} onchange={(event) => commit("size", event.currentTarget)} />
      <span class="inspector-unit">{inspected.unit}</span></span
    >{/key}
  </div>
  {#if inspected.hexStep}
    <p class="inspector-step"><ScaleGlyph cell={inspected.hexStep.cell} /> = {inspected.hexStep.text}</p>
  {/if}
{/if}
