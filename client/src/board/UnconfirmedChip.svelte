<script lang="ts">
  import type { UnconfirmedOps } from "../state/unconfirmed-ops.svelte";

  // How many of this seat's ops the server has not confirmed ([UI-74], [UI-74b]); nothing while there are none.

  let { unconfirmed }: { unconfirmed: UnconfirmedOps } = $props();

  const count = $derived(unconfirmed.count);
  const name = $derived(count === 1 ? "1 change unconfirmed" : `${count} changes unconfirmed`);
</script>

{#if count > 0}
  <span id="unconfirmed" class="unconfirmed" role="status" aria-label={name} title={name}>
    <span class="unconfirmed-ink" aria-hidden="true"></span>{count} unconfirmed
  </span>
{/if}
