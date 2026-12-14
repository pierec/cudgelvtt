<script lang="ts">
  import type { Cell } from "../domain/scale";

  // What a scale is per: a square, or a step between flat-top hexes.

  let { cell }: { cell: Cell } = $props();
</script>

<svg class="scale-glyph" data-cell={cell} viewBox="0 0 12 12" aria-hidden="true" focusable="false">
  {#if cell === "square"}
    <rect x="1.5" y="1.5" width="9" height="9" />
  {:else}
    <path d="M0.8 6 L3.4 1.5 H8.6 L11.2 6 L8.6 10.5 H3.4 Z" />
  {/if}
</svg>
