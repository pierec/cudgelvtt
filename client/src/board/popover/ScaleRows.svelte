<script lang="ts">
  import { NO_SCALES, scaleText } from "../../domain/scale";
  import type { Scales } from "../../domain/scale";
  import type { Scale } from "../../domain/wire";
  import type { Inspected } from "../../state/inspected";
  import { keepsKeyboard } from "../fields";
  import ScaleField from "../ScaleField.svelte";

  // A lone frame's own scales, a blank field showing the chamber's in its place ([SCALE-34]); `follow chamber` drops
  // both ([SCALE-36], [SCALE-37]).

  let { inspected, chamber, refused }: { inspected: Inspected | undefined; chamber: Scales; refused: () => void } = $props();

  const own = $derived(inspected?.scales);
  const setsOwn = $derived(own !== null && own !== undefined && (own.square_scale !== null || own.hex_scale !== null));

  let fields: HTMLElement | undefined = $state();

  function followed(scale: Scale | null): string {
    return scale ? scaleText(scale) : "none";
  }

  // A field being typed in would go on showing what was typed.
  function follow(): void {
    const field = document.activeElement;

    if (field instanceof HTMLElement && fields?.contains(field)) {
      field.blur();
    }

    inspected?.set("scales", NO_SCALES);
  }
</script>

{#if inspected && own}
  <div class="inspector-row inspector-scale">
    <span class="inspector-label">scale</span>
    <span class="scale-fields" bind:this={fields}>
      <ScaleField cell="square" scale={own.square_scale} placeholder={followed(chamber.square_scale)} commit={(scale) => inspected.set("scales", { square_scale: scale })} {refused} />
      <ScaleField cell="hex" scale={own.hex_scale} placeholder={followed(chamber.hex_scale)} commit={(scale) => inspected.set("scales", { hex_scale: scale })} {refused} />
    </span>
  </div>
  <div class="inspector-scale-note">
    {#if setsOwn}
      <span>its own scale</span>
      <button type="button" data-part="follow-chamber" use:keepsKeyboard onclick={follow}>follow chamber</button>
    {:else}
      <span>blank follows the chamber</span>
    {/if}
  </div>
{/if}
