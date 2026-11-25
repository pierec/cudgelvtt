<script lang="ts">
  // How many unconfirmed units this seat has: ops and image adds begun before their work ends ([UI-74], [UI-74e]).

  let { count }: { count: number } = $props();
  const name = $derived(count === 1 ? "1 change unconfirmed" : `${count} changes unconfirmed`);
</script>

{#if count > 0}
  <span id="unconfirmed" class="unconfirmed" role="status" aria-label={name} title={name}>
    <span class="unconfirmed-ink" aria-hidden="true"></span>{count} unconfirmed
  </span>
{/if}
