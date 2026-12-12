<script lang="ts">
  import type { BeckonNotice } from "../domain/beckon";
  import type { PlayfulNotice } from "../domain/skull-notices";
  import type { Chamber } from "../state/chamber.svelte";
  import type { Notice } from "../state/notices.svelte";
  import type { ViewportSlot } from "./viewport";

  // Every notice in one column, refusals and playful notices alike, each below those that arrived before it ([UI-89]).

  type Shown = { kind: "refusal"; notice: Notice; arrival: number } | { kind: "playful"; notice: PlayfulNotice; arrival: number };

  let { chamber, viewport }: { chamber: Chamber; viewport: ViewportSlot } = $props();

  const shown: Shown[] = $derived(
    [
      ...chamber.notices.items.map((notice): Shown => ({ kind: "refusal", notice, arrival: chamber.notices.arrivalOf(notice) })),
      ...chamber.playful.items.map((notice): Shown => ({ kind: "playful", notice, arrival: chamber.playful.arrivalOf(notice) })),
    ].sort((a, b) => a.arrival - b.arrival),
  );

  function received(notice: PlayfulNotice): BeckonNotice | null {
    return "status" in notice && notice.status === "beckon" && !notice.own ? notice : null;
  }

  function follow(notice: BeckonNotice): void {
    const size = viewport.current?.size();
    if (size) {
      chamber.beckons.follow(notice, size.width, size.height);
    }
  }
</script>

<ul id="notices" aria-label="notices" aria-live="polite">
  {#each shown as entry (entry.notice)}
    {#if entry.kind === "refusal"}
      <li class="refusal">{entry.notice.message}</li>
    {:else}
      {@const beckon = received(entry.notice)}
      <li class="playful" class:beckon={beckon !== null}>
        {#if beckon}
          <button type="button" onclick={() => follow(beckon)}>{beckon.text}</button>
        {:else}
          {entry.notice.text}
        {/if}
      </li>
    {/if}
  {/each}
</ul>
