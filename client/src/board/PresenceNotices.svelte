<script lang="ts">
  import type { BeckonNotice } from "../domain/beckon";
  import type { PlayfulNotice } from "../domain/skull-notices";
  import type { Chamber } from "../state/chamber.svelte";
  import type { ViewportSlot } from "./viewport";

  let { chamber, viewport }: { chamber: Chamber; viewport: ViewportSlot } = $props();

  function received(notice: PlayfulNotice): BeckonNotice | null {
    return "status" in notice && notice.status === "beckon" && !notice.own ? notice : null;
  }

  function follow(notice: BeckonNotice): void {
    const size = viewport.current?.size();
    if (size) {
      chamber.follow(notice, size.width, size.height);
    }
  }
</script>

<ul id="presence-notices" aria-label="presence notices" aria-live="polite">
  {#each chamber.playful.items as notice (notice)}
    {@const beckon = received(notice)}
    <li class:beckon={beckon !== null}>
      {#if beckon}
        <button type="button" onclick={() => follow(beckon)}>{beckon.text}</button>
      {:else}
        {notice.text}
      {/if}
    </li>
  {/each}
</ul>
