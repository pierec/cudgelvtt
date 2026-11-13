<script lang="ts">
  import type { Peer } from "../domain/wire";

  let { peers }: { peers: readonly Peer[] } = $props();
</script>

<ul id="roster" aria-label="roster">
  {#each peers as peer}
    <li>{peer.name}</li>
  {/each}
</ul>
<span id="roster-count">{peers.length} connected</span>
