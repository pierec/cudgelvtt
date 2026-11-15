<script lang="ts">
  import type { Peer } from "../domain/wire";

  // The member count opens and closes the roster of connected members ([PRES-2] to [PRES-2c]).

  let { peers }: { peers: readonly Peer[] } = $props();

  let open = $state(false);
  let container: HTMLElement | undefined = $state();

  function closeOnEscape(event: KeyboardEvent): void {
    if (open && event.key === "Escape") {
      open = false;
    }
  }

  function closeOutside(event: PointerEvent): void {
    if (open && container && event.target instanceof Node && !container.contains(event.target)) {
      open = false;
    }
  }
</script>

<svelte:window onkeydown={closeOnEscape} onpointerdown={closeOutside} />

<div class="roster" bind:this={container}>
  <button type="button" id="roster-count" aria-expanded={open} aria-controls="roster" onclick={() => (open = !open)}>{peers.length} connected</button>
  {#if open}
    <ul id="roster" aria-label="roster">
      {#each peers as peer}
        <li>{peer.name}</li>
      {/each}
    </ul>
  {/if}
</div>
