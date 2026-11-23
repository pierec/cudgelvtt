<script lang="ts">
  import { ownName } from "../domain/model";
  import type { Chamber } from "../state/chamber.svelte";
  import { typedValue } from "./fields";
  import Roster from "./Roster.svelte";

  let { chamber }: { chamber: Chamber } = $props();

  const MAX_CHAMBER_NAME_LENGTH = 120;

  // An invalid or unchanged edit snaps back to the committed value.
  function commitName(event: Event & { currentTarget: HTMLInputElement }): void {
    const field = event.currentTarget;
    const name = field.value.trim();

    if (name === "" || [...name].length > MAX_CHAMBER_NAME_LENGTH || name === chamber.sync.meta.name) {
      field.value = chamber.sync.meta.name;
    } else {
      chamber.sync.submitMeta({ name });
    }
  }
</script>

<header>
  <a class="wordmark" href="/">Cudgel <span class="vtt">VTT</span></a>
  <input id="chamber-name" type="text" aria-label="chamber name" size="20" use:typedValue={String(chamber.sync.meta.name)} onchange={commitName} />
  <span class="member-controls">
    <button type="button" id="rename" onclick={() => chamber.naming.renameSelf(ownName(chamber.sync.model))}>rename</button>
    <Roster peers={chamber.sync.peers} />
    <button
      type="button"
      id="skull"
      aria-label="skull"
      aria-pressed={chamber.sync.meta.skull}
      onclick={() => chamber.sync.submitMeta({ skull: !chamber.sync.meta.skull })}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path class="bone" d="M12 2.5c-4.7 0-8 3.2-8 7.8 0 2.8 1.2 4.4 2.8 5.5v3.2h2v-2h2.4v2h2.4v-2H16v2h2v-3.2c1.6-1.1 2.8-2.7 2.8-5.5 0-4.6-3.3-7.8-8-7.8Z" />
        <circle class="hollow" cx="9" cy="10.7" r="1.8" />
        <circle class="hollow" cx="15" cy="10.7" r="1.8" />
        <path class="hollow" d="M12 13.4l-1.2 2h2.4z" />
      </svg>
    </button>
  </span>
</header>
