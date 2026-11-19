<script lang="ts">
  import { TOOLS } from "../state/board.svelte";
  import type { BoardStore } from "../state/board.svelte";
  import { keepsKeyboard, typedValue } from "./fields";
  import HelpDialog from "./HelpDialog.svelte";
  import { resetZoomOf } from "./input";
  import { TOOL_KEYS, toolLabel } from "./tools/keys";

  const KEYS = new Map(TOOL_KEYS.map((entry) => [entry.tool, entry]));

  let { store }: { store: BoardStore } = $props();

  let helping = $state(false);

  function commitGrid(event: Event & { currentTarget: HTMLInputElement }): void {
    const field = event.currentTarget;
    const period = Number(field.value.trim() === "" ? Number.NaN : field.value);

    if (!Number.isFinite(period) || period <= 0 || period === store.meta.grid_period) {
      field.value = String(store.meta.grid_period);
    } else {
      store.submitMeta({ grid_period: period });
    }
  }

  function resetZoom(): void {
    if (store.canvas) {
      resetZoomOf(store, store.canvas);
    }
  }
</script>

<div role="toolbar" aria-label="tools">
  {#each TOOLS as tool (tool)}
    <button type="button" data-tool={tool} aria-pressed={store.tool === tool} aria-keyshortcuts={KEYS.get(tool)?.code.replace(/^(Digit|Key)/, "")} use:keepsKeyboard onclick={() => store.selectTool(tool)}>{toolLabel(tool)}{#if KEYS.get(tool)}<kbd aria-hidden="true">{KEYS.get(tool)?.label}</kbd>{/if}</button>
  {/each}
  <div role="group" aria-label="grid">
    <label class="grid-label" for="grid-period">grid</label>
    <input id="grid-period" type="text" inputmode="decimal" aria-label="grid" size="3" use:typedValue={String(store.meta.grid_period)} onchange={commitGrid} />
    <label class="toggle" use:keepsKeyboard><input type="checkbox" id="snap" bind:checked={store.snapping} /> snap</label>
  </div>
  <button type="button" id="reset-zoom" use:keepsKeyboard onclick={resetZoom}>reset zoom</button>
  <button type="button" data-part="help" aria-haspopup="dialog" use:keepsKeyboard onclick={() => (helping = true)}>help</button>
</div>
<HelpDialog bind:open={helping} />
