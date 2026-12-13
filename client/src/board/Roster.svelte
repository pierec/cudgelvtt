<script lang="ts">
  import type { Peer } from "../domain/wire";
  import { Dismissible } from "../state/dismissals.svelte";
  import type { Dismissals } from "../state/dismissals.svelte";

  // The member count opens and closes the roster of connected members ([PRES-2] to [PRES-2c]); while it is open, the
  // board's first Esc closes it and does nothing else ([PRES-2d]).

  let { peers, dismissals }: { peers: readonly Peer[]; dismissals: Dismissals } = $props();

  const roster = $derived(new Dismissible(dismissals));
  let container: HTMLElement | undefined = $state();

  $effect(() => {
    const shown = roster;

    return () => shown.hide();
  });

  function closeOutside(event: PointerEvent): void {
    if (roster.open && container && event.target instanceof Node && !container.contains(event.target)) {
      roster.hide();
    }
  }
</script>

<svelte:window onpointerdown={closeOutside} />

<div class="roster" bind:this={container}>
  <button type="button" id="roster-count" aria-expanded={roster.open} aria-controls="roster" onclick={() => roster.toggle()}>{peers.length} connected</button>
  {#if roster.open}
    <ul id="roster" aria-label="roster">
      {#each peers as peer}
        <li>{peer.name}</li>
      {/each}
    </ul>
  {/if}
</div>
