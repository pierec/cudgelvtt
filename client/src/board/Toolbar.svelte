<script lang="ts">
  import type { Chamber } from "../state/chamber.svelte";
  import { TOOLS } from "../tools/context";
  import { keepsKeyboard } from "./fields";
  import { SNAP_KEY, TOOL_KEYS, toolLabel } from "./keys";

  const KEYS = new Map(TOOL_KEYS.map((entry) => [entry.tool, entry]));

  let { chamber }: { chamber: Chamber } = $props();
</script>

<div role="toolbar" aria-label="tools">
  {#each TOOLS as tool (tool)}
    <button type="button" data-tool={tool} aria-pressed={chamber.interaction.tool === tool} aria-keyshortcuts={KEYS.get(tool)?.code.replace(/^(Digit|Key)/, "")} use:keepsKeyboard onclick={() => chamber.interaction.selectTool(tool)}>{toolLabel(tool)}{#if KEYS.get(tool)}<kbd aria-hidden="true">{KEYS.get(tool)?.label}</kbd>{/if}</button>
  {/each}
  <button type="button" id="snap" aria-pressed={chamber.interaction.snapping} aria-keyshortcuts={SNAP_KEY.label} use:keepsKeyboard onclick={() => (chamber.interaction.snapping = !chamber.interaction.snapping)} aria-label="snap to grid">snap<kbd aria-hidden="true">{SNAP_KEY.label}</kbd></button>
</div>
