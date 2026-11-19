<script lang="ts">
  import type { PlayfulNotice } from "../domain/skull-notices";

  let { notices }: { notices: readonly PlayfulNotice[] } = $props();
</script>

<ul id="presence-notices" aria-label="presence notices" aria-live="polite">
  {#each notices as notice}
    <li>{notice.text}</li>
  {/each}
</ul>
