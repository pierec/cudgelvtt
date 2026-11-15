<script lang="ts">
  import type { PresenceNotice } from "../domain/presence-notices";

  let { notices }: { notices: readonly PresenceNotice[] } = $props();
</script>

<ul id="presence-notices" aria-label="presence notices" aria-live="polite">
  {#each notices as notice}
    <li>{notice.text}</li>
  {/each}
</ul>
