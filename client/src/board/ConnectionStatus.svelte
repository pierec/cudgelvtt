<script lang="ts">
  import type { Connection } from "../state/sync.svelte";

  let { connection }: { connection: Connection } = $props();
</script>

<p id="connection-banner" role="alert" hidden={connection !== "disconnected"}>Disconnected. Reconnecting… Edits are paused.</p>
<p id="resyncing" role="status" hidden={connection !== "resyncing"}>Resyncing… Edits are paused.</p>
