<script lang="ts">
  import type { Chamber } from "../state/chamber.svelte";
  import { cleansName } from "./fields";

  // The name prompt: Enter takes the name typed, trimmed; Esc dismisses it. It stays open until the name is taken,
  // so a refusal is shown in it ([UI-14d]).

  let { chamber }: { chamber: Chamber } = $props();

  let dialog: HTMLDialogElement;
  let field: HTMLInputElement;

  $effect(() => {
    const prompt = chamber.naming.prompt;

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
    void chamber.naming.take(field.value, true);
  }
</script>

<dialog bind:this={dialog} id="name-prompt" class="dr" aria-label="name" onclose={() => chamber.naming.close()}>
  <form onsubmit={submit}>
    <label>Thy name <input bind:this={field} type="text" autocomplete="off" size="20" use:cleansName /></label>
    <p role="alert" hidden={chamber.naming.prompt.refusal === ""}>{chamber.naming.prompt.refusal}</p>
  </form>
</dialog>
