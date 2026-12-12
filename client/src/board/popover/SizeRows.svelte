<script lang="ts">
  import { propText } from "../../state/inspected";
  import type { Inspected, SizeField } from "../../state/inspected";
  import { shownValue, typedValue } from "../fields";
  import { showsSize } from "../inspector";

  // The box of a room or POI, and the hex tool's orientation and size. A size the target cannot take snaps back.

  let { inspected }: { inspected: Inspected | undefined } = $props();

  function commit(field: SizeField, input: HTMLInputElement): void {
    if (inspected && !inspected.resize(field, Number(input.value))) {
      input.value = field === "size" ? propText(inspected, "size") : String(inspected.size[field]);
    }
  }
</script>

<div class="inspector-row" hidden={!showsSize(inspected)}>
  <span class="inspector-label">size</span>
  {#key inspected?.target}<span class="inspector-size"
    ><label for="popover-w">w</label>
    <input id="popover-w" data-part="w" type="text" inputmode="decimal" size="6" use:typedValue={String(inspected?.size.w ?? "")} onchange={(event) => commit("w", event.currentTarget)} />
    <label for="popover-h">h</label>
    <input id="popover-h" data-part="h" type="text" inputmode="decimal" size="6" use:typedValue={String(inspected?.size.h ?? "")} onchange={(event) => commit("h", event.currentTarget)} /></span
  >{/key}
</div>
{#if inspected?.placing && inspected.kind === "hex"}
  <div class="inspector-row inspector-orientation">
    <label class="inspector-label" for="popover-orientation">orientation</label>
    <select id="popover-orientation" data-part="orientation" use:shownValue={propText(inspected, "orientation")} onchange={(event) => inspected.set("orientation", event.currentTarget.value)}>
      <option value="flat">flat-top</option>
      <option value="pointy">pointy-top</option>
    </select>
  </div>
  <div class="inspector-row">
    <label class="inspector-label" for="popover-hex-size">size</label>
    <input id="popover-hex-size" data-part="size" type="text" inputmode="decimal" size="6" use:typedValue={propText(inspected, "size")} onchange={(event) => commit("size", event.currentTarget)} />
  </div>
{/if}
