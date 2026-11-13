<script lang="ts">
  import { TOOLS } from "../state/board.svelte";
  import type { BoardStore } from "../state/board.svelte";
  import { keepsKeyboard } from "./fields";
  import Icon from "./Icon.svelte";

  let { store }: { store: BoardStore } = $props();
</script>

<div role="toolbar" aria-label="tools">
  {#each TOOLS as tool (tool)}
    <button type="button" data-tool={tool} aria-pressed={store.tool === tool} use:keepsKeyboard onclick={() => store.selectTool(tool)}><Icon glyph={tool} />{tool}</button>
  {/each}
  <button type="button" id="keep-tool" aria-pressed={store.keepTool} use:keepsKeyboard onclick={() => (store.keepTool = !store.keepTool)}><Icon glyph="keep tool" />keep tool</button>
  <button type="button" id="undo" disabled={store.undoDepth === 0} use:keepsKeyboard onclick={() => store.undo()}><Icon glyph="undo" />undo</button>
  <button type="button" id="redo" disabled={store.redoDepth === 0} use:keepsKeyboard onclick={() => store.redo()}><Icon glyph="redo" />redo</button>
</div>
