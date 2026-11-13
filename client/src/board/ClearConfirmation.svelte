<script lang="ts">
  // Clearing the board waits for the member to confirm.

  let { open = $bindable(false), onconfirm }: { open?: boolean; onconfirm: () => void } = $props();

  let dialog: HTMLDialogElement;

  $effect(() => {
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  });

  function confirm(): void {
    open = false;
    onconfirm();
  }
</script>

<dialog bind:this={dialog} id="clear-confirmation" class="dr" role="alertdialog" aria-label="clear the board" onclose={() => (open = false)}>
  <p>Remove every object from the board for everyone?</p>
  <button type="button" data-part="cancel" onclick={() => (open = false)}>cancel</button>
  <button type="button" data-part="confirm" onclick={confirm}>confirm</button>
</dialog>
