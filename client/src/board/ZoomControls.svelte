<script lang="ts">
  import type { Chamber } from "../state/chamber.svelte";
  import { keepsKeyboard } from "./fields";
  import { resetZoomOf, zoomByFactorOf } from "./input";
  import type { ViewportSlot } from "./viewport";

  // The zoom group over the canvas's lower-left corner, with the view's zoom as a whole percentage ([UI-88b]–[UI-88d]).

  const ZOOM_STEP = 1.25;

  let { chamber, viewport }: { chamber: Chamber; viewport: ViewportSlot } = $props();

  const readout = $derived(`${Math.round(chamber.board.view.zoom * 100)}%`);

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

<div class="zoom-controls" role="group" aria-label="zoom">
  <button type="button" id="zoom-in" aria-label="zoom +" use:keepsKeyboard onclick={() => zoom(ZOOM_STEP)}>+</button>
  <output class="zoom-readout">{readout}</output>
  <button type="button" id="zoom-out" aria-label="zoom -" use:keepsKeyboard onclick={() => zoom(1 / ZOOM_STEP)}>−</button>
  <button type="button" id="reset-zoom" aria-label="reset zoom" use:keepsKeyboard onclick={resetZoom}>reset</button>
</div>
