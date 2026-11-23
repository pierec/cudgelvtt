<script lang="ts">
  import type { Chamber } from "../state/chamber.svelte";

  // Laid over the board once the session is no longer accepted ([CHAM-6b]); it cannot be dismissed.

  let { chamber }: { chamber: Chamber } = $props();

  let dialog: HTMLDialogElement;

  $effect(() => {
    if (chamber.sync.sessionEnded && !dialog.open) {
      dialog.showModal();
    }
  });
</script>

<dialog bind:this={dialog} id="rejoin" class="dr" aria-label="rejoin" oncancel={(event) => event.preventDefault()}>
  <p>Your session has ended. Rejoin with the obol to keep editing.</p>
  <button type="button" data-part="rejoin" onclick={() => chamber.rejoin()}>rejoin</button>
</dialog>
