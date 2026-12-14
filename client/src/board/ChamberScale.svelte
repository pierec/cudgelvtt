<script lang="ts">
  import { chamberScales, SCALE_UNREADABLE, scaleText } from "../domain/scale";
  import type { MetaPatch } from "../domain/wire";
  import type { Chamber } from "../state/chamber.svelte";
  import { Dismissible } from "../state/dismissals.svelte";
  import { keepsKeyboard } from "./fields";
  import ScaleField from "./ScaleField.svelte";
  import ScaleGlyph from "./ScaleGlyph.svelte";

  // The top bar's scale button shows the chamber's scales for every member ([SCALE-25], [SCALE-26]) and opens the
  // Chamber scale panel that edits them ([SCALE-27]). While the panel is open, Esc closes it and does nothing else,
  // throwing away what a field holds uncommitted ([SCALE-31], [SCALE-32]); a press outside it closes it as leaving its
  // field would ([SCALE-33]).

  let { chamber }: { chamber: Chamber } = $props();

  const scales = $derived(chamberScales(chamber.sync.meta));
  const panel = $derived(new Dismissible(chamber.dismissals));

  let button: HTMLButtonElement;
  let region: HTMLElement | undefined = $state();

  $effect(() => {
    const shown = panel;

    return () => shown.hide();
  });

  // A field being typed in commits as it is left.
  function leaveField(): void {
    const field = document.activeElement;

    if (region && field instanceof HTMLInputElement && region.contains(field)) {
      field.blur();
    }
  }

  function toggle(): void {
    leaveField();
    panel.toggle();
  }

  function closeOutside(event: PointerEvent): void {
    if (panel.open && event.target instanceof Node && !region?.contains(event.target) && !button.contains(event.target)) {
      leaveField();
      panel.hide();
    }
  }

  // Esc from a field leaves it without committing what it holds.
  let discarding = false;

  function closeOnEscape(event: KeyboardEvent): void {
    if (event.key !== "Escape" || event.repeat || !(event.target instanceof Node) || !region?.contains(event.target)) {
      return;
    }

    discarding = true;
    leaveField();
    discarding = false;
    panel.hide();
  }

  function committed(patch: MetaPatch): void {
    if (!discarding) {
      chamber.sync.submitMeta(patch);
    }
  }

  function refused(): void {
    if (!discarding) {
      chamber.sync.refuse(SCALE_UNREADABLE);
    }
  }

  // Under the button, kept inside the window.
  function placed(node: HTMLElement): void {
    const at = button.getBoundingClientRect();

    node.style.top = `${at.bottom + 6}px`;
    node.style.left = `${Math.max(8, Math.min(at.right - node.offsetWidth, innerWidth - node.offsetWidth - 8))}px`;
  }
</script>

<svelte:window onpointerdown={closeOutside} onkeydown={closeOnEscape} />

<button type="button" id="scale" bind:this={button} aria-label="chamber scale" aria-expanded={panel.open} aria-controls="scale-panel" use:keepsKeyboard onclick={toggle}>
  {#if scales.square_scale || scales.hex_scale}
    {#if scales.square_scale}<span class="scale-chip"><ScaleGlyph cell="square" />{scaleText(scales.square_scale)}</span>{/if}
    {#if scales.hex_scale}<span class="scale-chip"><ScaleGlyph cell="hex" />{scaleText(scales.hex_scale)}</span>{/if}
  {:else}
    scale
  {/if}
</button>
{#if panel.open}
  <section id="scale-panel" class="dr" aria-label="Chamber scale" bind:this={region} use:placed>
    <h2>Chamber scale</h2>
    <p class="scale-panel-note">What one square and one hex step read as, for everyone. A frame may set its own.</p>
    <ScaleField
      cell="square"
      scale={scales.square_scale}
      placeholder="e.g. 5 ft"
      commit={(scale) => committed({ square_scale: scale })}
      {refused}
    />
    <ScaleField
      cell="hex"
      scale={scales.hex_scale}
      placeholder="e.g. 6 mi"
      commit={(scale) => committed({ hex_scale: scale })}
      {refused}
    />
  </section>
{/if}
