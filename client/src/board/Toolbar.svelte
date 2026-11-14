<script lang="ts">
  import { TOOLS } from "../state/board.svelte";
  import type { BoardStore, Tool } from "../state/board.svelte";
  import { keepsKeyboard } from "./fields";
  import { TOOL_KEYS } from "./tools/keys";

  const LABELS: Partial<Record<Tool, string>> = { poi: "POI" };

  const KEYS = new Map(TOOL_KEYS.map((entry) => [entry.tool, entry]));

  let { store }: { store: BoardStore } = $props();
</script>

<div role="toolbar" aria-label="tools">
  {#each TOOLS as tool (tool)}
    <button type="button" data-tool={tool} aria-pressed={store.tool === tool} aria-keyshortcuts={KEYS.get(tool)?.code.replace(/^(Digit|Key)/, "")} use:keepsKeyboard onclick={() => store.selectTool(tool)}>{LABELS[tool] ?? tool}{#if KEYS.get(tool)}<kbd aria-hidden="true">{KEYS.get(tool)?.label}</kbd>{/if}</button>
  {/each}
  <button type="button" id="undo" disabled={store.undoDepth === 0} use:keepsKeyboard aria-keyshortcuts="Control+Z" onclick={() => store.undo()}>undo<kbd aria-hidden="true">Ctrl+Z</kbd></button>
  <button type="button" id="redo" disabled={store.redoDepth === 0} use:keepsKeyboard aria-keyshortcuts="Control+Shift+Z" onclick={() => store.redo()}>redo<kbd aria-hidden="true">Ctrl+Shift+Z</kbd></button>
</div>
