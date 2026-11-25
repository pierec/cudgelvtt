<script lang="ts">
  import { ownName } from "../domain/model";
  import type { Chamber } from "../state/chamber.svelte";
  import { typedValueKept } from "./fields";
  import Roster from "./Roster.svelte";
  import UnconfirmedChip from "./UnconfirmedChip.svelte";

  let { chamber }: { chamber: Chamber } = $props();

  const MAX_CHAMBER_NAME_LENGTH = 120;

  // A name refused while edits are paused stays in the field until it is sent or Esc reverts it ([SYNC-15h]).
  let nameKept = false;
  let changedSinceFocus = false;

  // An invalid or unchanged edit snaps back to the committed value.
  function commitName(field: HTMLInputElement): void {
    const name = field.value.trim();

    if (name === "" || [...name].length > MAX_CHAMBER_NAME_LENGTH || name === chamber.sync.meta.name) {
      nameKept = false;
      field.value = chamber.sync.meta.name;
    } else {
      nameKept = !chamber.sync.submitMeta({ name });
    }
  }

  function nameChanged(event: Event & { currentTarget: HTMLInputElement }): void {
    changedSinceFocus = true;
    commitName(event.currentTarget);
  }

  // A kept name left unchanged is committed again when the field is left, as edits may have resumed.
  function nameLeft(event: FocusEvent & { currentTarget: HTMLInputElement }): void {
    if (nameKept && !changedSinceFocus) {
      commitName(event.currentTarget);
    }
  }

  function revertName(event: KeyboardEvent & { currentTarget: HTMLInputElement }): void {
    if (event.key === "Escape") {
      nameKept = false;
      event.currentTarget.value = chamber.sync.meta.name;
    }
  }
</script>

<header>
  <a class="wordmark" href="/">Cudgel <span class="vtt">VTT</span></a>
  <input
    id="chamber-name"
    type="text"
    aria-label="chamber name"
    size="20"
    use:typedValueKept={{ value: String(chamber.sync.meta.name), keeps: () => nameKept }}
    onfocus={() => (changedSinceFocus = false)}
    onchange={nameChanged}
    onblur={nameLeft}
    onkeydown={revertName}
  />
  <span class="member-controls">
    <UnconfirmedChip count={chamber.unconfirmedOps.count + chamber.pendingImages.count} />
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
