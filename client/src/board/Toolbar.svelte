<script lang="ts">
  import { TOOLS } from "../state/board.svelte";
  import type { BoardStore, Tool } from "../state/board.svelte";
  import { keepsKeyboard } from "./fields";

  const LABELS: Partial<Record<Tool, string>> = { poi: "POI" };

  let { store }: { store: BoardStore } = $props();
</script>

<div role="toolbar" aria-label="tools">
  {#each TOOLS as tool (tool)}
    <button type="button" data-tool={tool} aria-pressed={store.tool === tool} use:keepsKeyboard onclick={() => store.selectTool(tool)}>{LABELS[tool] ?? tool}</button>
  {/each}
  <button type="button" id="keep-tool" aria-pressed={store.keepTool} use:keepsKeyboard onclick={() => (store.keepTool = !store.keepTool)}>keep tool</button>
  <button type="button" id="undo" disabled={store.undoDepth === 0} use:keepsKeyboard onclick={() => store.undo()}>undo</button>
  <button type="button" id="redo" disabled={store.redoDepth === 0} use:keepsKeyboard onclick={() => store.redo()}>redo</button>
</div>
