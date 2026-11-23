<script lang="ts">
  import type { Connection } from "../state/chamber.svelte";

  let { connection }: { connection: Connection } = $props();
</script>

<p id="connection-banner" role="alert" hidden={connection !== "disconnected"}>Disconnected. Reconnecting…</p>
<p id="resyncing" role="status" hidden={connection !== "resyncing"}>Resyncing…</p>
