<script lang="ts">
  // The keyboard shortcuts and image dropping, which nothing else on screen shows ([UI-35], [UI-35b]).

  import { BOARD_SHORTCUTS, TOOL_KEYS, toolLabel } from "./keys";

  let { open = $bindable(false) }: { open?: boolean } = $props();

  let dialog: HTMLDialogElement;

  const VERSION = `cudgelvtt ${__CUDGEL_VERSION__}`;

  const SHORTCUTS = [...TOOL_KEYS.map((entry) => ({ keys: [entry.label], action: `${toolLabel(entry.tool)} tool` })), ...BOARD_SHORTCUTS];

  $effect(() => {
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  });
</script>

<dialog bind:this={dialog} id="help" class="dr" aria-label="help" onclose={() => (open = false)}>
  <p>Drop an image file on the canvas to add it to the board, or paste an image with Ctrl/Cmd+V.</p>
  <table aria-label="keyboard shortcuts">
    <tbody>
      {#each SHORTCUTS as shortcut, index (index)}
        <tr>
          <td>{#each shortcut.keys as key (key)}<kbd>{key}</kbd>{/each}</td>
          <td>{shortcut.action}</td>
        </tr>
      {/each}
    </tbody>
  </table>
  <footer>
    <button type="button" data-part="close" onclick={() => (open = false)}>close</button>
    <span class="version">{VERSION}</span>
  </footer>
</dialog>
