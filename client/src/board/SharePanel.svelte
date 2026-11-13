<script lang="ts">
  // The share panel: the chamber URL, never the obol ([UI-10]).

  let { url, open = $bindable(false) }: { url: string; open?: boolean } = $props();

  let panel: HTMLDialogElement;

  $effect(() => {
    if (open && !panel.open) {
      panel.show();
    } else if (!open && panel.open) {
      panel.close();
    }
  });
</script>

<dialog bind:this={panel} id="share-panel" class="dr" aria-label="share" onclose={() => (open = false)}>
  <input type="text" readonly size="40" aria-label="chamber URL" value={url} />
  <button type="button" data-part="close" onclick={() => (open = false)}>close</button>
</dialog>
