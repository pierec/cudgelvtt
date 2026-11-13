<script lang="ts">
  import type { BoardStore } from "../state/board.svelte";

  // The name prompt: Enter takes the name typed, trimmed; Esc dismisses it. It stays open until the name is taken,
  // so a refusal is shown in it ([UI-14d]).

  let { store }: { store: BoardStore } = $props();

  let dialog: HTMLDialogElement;
  let field: HTMLInputElement;

  $effect(() => {
    const prompt = store.namePrompt;

    if (prompt.open) {
      if (!dialog.open) {
        field.value = prompt.name;
        dialog.showModal();
      }

      field.focus();
    } else if (dialog.open) {
      dialog.close();
    }
  });

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    void store.takeName(field.value.trim(), true);
  }
</script>

<dialog bind:this={dialog} id="name-prompt" class="dr" aria-label="name" onclose={() => store.closeNamePrompt()}>
  <form onsubmit={submit}>
    <label>Thy name <input bind:this={field} type="text" autocomplete="off" size="20" /></label>
    <p role="alert" hidden={store.namePrompt.refusal === ""}>{store.namePrompt.refusal}</p>
  </form>
</dialog>
