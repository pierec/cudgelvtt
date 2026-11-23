<script lang="ts">
  import type { Notice } from "../state/notices.svelte";

  // The notices of refused changes, each shown until it expires.

  let { notices }: { notices: readonly Notice[] } = $props();
</script>

<ul id="notices" aria-label="notices" aria-live="polite">
  {#each notices as notice}
    <li>{notice.message}</li>
  {/each}
</ul>
