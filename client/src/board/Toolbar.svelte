<script lang="ts">
  import { TOOLS } from "../state/board.svelte";
  import type { BoardStore } from "../state/board.svelte";
  import { keepsKeyboard } from "./fields";
  import HelpDialog from "./HelpDialog.svelte";
  import { TOOL_KEYS, toolLabel } from "./tools/keys";

  const KEYS = new Map(TOOL_KEYS.map((entry) => [entry.tool, entry]));

  let { store }: { store: BoardStore } = $props();

  let helping = $state(false);
</script>

<div role="toolbar" aria-label="tools">
  {#each TOOLS as tool (tool)}
    <button type="button" data-tool={tool} aria-pressed={store.tool === tool} aria-keyshortcuts={KEYS.get(tool)?.code.replace(/^(Digit|Key)/, "")} use:keepsKeyboard onclick={() => store.selectTool(tool)}>{toolLabel(tool)}{#if KEYS.get(tool)}<kbd aria-hidden="true">{KEYS.get(tool)?.label}</kbd>{/if}</button>
  {/each}
  <button type="button" data-part="help" aria-haspopup="dialog" use:keepsKeyboard onclick={() => (helping = true)}>help</button>
</div>
<HelpDialog bind:open={helping} />
