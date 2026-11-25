<script lang="ts">
  import type { Chamber } from "../state/chamber.svelte";
  import { TOOLS } from "../tools/context";
  import { keepsKeyboard } from "./fields";
  import HelpDialog from "./HelpDialog.svelte";
  import { resetZoomOf, zoomByFactorOf } from "./input";
  import { TOOL_KEYS, toolLabel } from "./keys";
  import type { ViewportSlot } from "./viewport";

  const KEYS = new Map(TOOL_KEYS.map((entry) => [entry.tool, entry]));
  const ZOOM_STEP = 1.25;

  let { chamber, viewport }: { chamber: Chamber; viewport: ViewportSlot } = $props();

  let helping = $state(false);

  function zoom(factor: number): void {
    if (viewport.current) {
      zoomByFactorOf(chamber, viewport.current, factor);
    }
  }

  function resetZoom(): void {
    if (viewport.current) {
      resetZoomOf(chamber, viewport.current);
    }
  }
</script>

<div role="toolbar" aria-label="tools">
  {#each TOOLS as tool (tool)}
    <button type="button" data-tool={tool} aria-pressed={chamber.interaction.tool === tool} aria-keyshortcuts={KEYS.get(tool)?.code.replace(/^(Digit|Key)/, "")} use:keepsKeyboard onclick={() => chamber.interaction.selectTool(tool)}>{toolLabel(tool)}{#if KEYS.get(tool)}<kbd aria-hidden="true">{KEYS.get(tool)?.label}</kbd>{/if}</button>
  {/each}
  <label class="toggle snap-toggle" use:keepsKeyboard><input type="checkbox" id="snap" bind:checked={chamber.interaction.snapping} /> snap to grid</label>
  <span class="view-controls">
    <button type="button" id="zoom-in" use:keepsKeyboard onclick={() => zoom(ZOOM_STEP)}>zoom +</button>
    <button type="button" id="zoom-out" use:keepsKeyboard onclick={() => zoom(1 / ZOOM_STEP)}>zoom -</button>
    <button type="button" id="reset-zoom" use:keepsKeyboard onclick={resetZoom}>reset zoom</button>
    <button type="button" data-part="help" aria-haspopup="dialog" use:keepsKeyboard onclick={() => (helping = true)}>help</button>
  </span>
</div>
<HelpDialog bind:open={helping} />
