<script lang="ts">
  import type { BoardStore } from "../state/board.svelte";
  import { keepsKeyboard, typedValue } from "./fields";
  import { resetZoomOf } from "./input";
  import Roster from "./Roster.svelte";

  let { store, onshare, onclear }: { store: BoardStore; onshare: () => void; onclear: () => void } = $props();

  const MAX_CHAMBER_NAME_LENGTH = 120;

  // An invalid or unchanged edit snaps back to the committed value.
  function commitName(event: Event & { currentTarget: HTMLInputElement }): void {
    const field = event.currentTarget;
    const name = field.value.trim();

    if (name === "" || [...name].length > MAX_CHAMBER_NAME_LENGTH || name === store.meta.name) {
      field.value = store.meta.name;
    } else {
      store.submitMeta({ name });
    }
  }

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

<header>
  <span class="wordmark">Cudgel <span class="vtt">VTT</span></span>
  <input id="chamber-name" type="text" aria-label="chamber name" size="20" use:typedValue={String(store.meta.name)} onchange={commitName} />
  <input id="grid-period" type="text" inputmode="decimal" aria-label="grid" size="4" use:typedValue={String(store.meta.grid_period)} onchange={commitGrid} />
  <button type="button" id="share" onclick={onshare}>share</button>
  <button type="button" id="rename" onclick={() => store.renameSelf()}>rename</button>
  <button type="button" id="reset-zoom" use:keepsKeyboard onclick={resetZoom}>reset zoom</button>
  <button type="button" id="clear" onclick={onclear}>clear</button>
  <label class="toggle" use:keepsKeyboard><input type="checkbox" id="snap" bind:checked={store.snapping} /> snap</label>
  <Roster peers={store.peers} />
</header>
