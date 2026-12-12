<script lang="ts">
  import { decorationsWith, LINE_DASHES, LINE_DECORATIONS, LINE_WEIGHTS, orderedDecorations } from "../../domain/lines";
  import type { LineDecoration } from "../../domain/wire";
  import { LINE_WEIGHT_PIXELS } from "../../render/style";
  import { propText } from "../../state/inspected";
  import type { Inspected } from "../../state/inspected";
  import { keepsKeyboard, keepsLabelKeyboard } from "../fields";
  import { showsRow } from "../inspector";

  // The weight and dash of a line or frame, and a line's decorations ([UI-56], [UI-57], [UI-79], [FRAME-14]).

  let { inspected }: { inspected: Inspected | undefined } = $props();

  // Each weight's and dash's sample, drawn as the board draws it, in a 28 × 10 box.
  const DASH_SAMPLE: Record<string, { dash: string; cap: "butt" | "round"; width: number }> = {
    solid: { dash: "none", cap: "round", width: 1.5 },
    dashed: { dash: "7 5", cap: "butt", width: 1.5 },
    dotted: { dash: "0 6", cap: "round", width: 2 },
  };

  const weight = $derived(inspected ? propText(inspected, "weight") : "");
  const dash = $derived(inspected ? propText(inspected, "dash") : "");
  const decorations = $derived(orderedDecorations(inspected?.fields.decorations));

  function decorate(decoration: LineDecoration, on: boolean): void {
    inspected?.set("decorations", decorationsWith(inspected.fields.decorations, decoration, on));
  }
</script>

<div class="inspector-row" hidden={!showsRow("weight", inspected)}>
  <span class="inspector-label">weight</span>
  <div class="line-style" role="group" aria-label="weight" data-part="weight">
    {#each LINE_WEIGHTS as choice (choice)}
      <button type="button" class="sample" aria-label={choice} title={choice} aria-pressed={weight === choice ? "true" : "false"} use:keepsKeyboard onclick={() => inspected?.set("weight", choice)}>
        <svg viewBox="0 0 28 10" width="28" height="10" aria-hidden="true"><line x1="2" y1="5" x2="26" y2="5" stroke-width={LINE_WEIGHT_PIXELS[choice]} /></svg>
      </button>
    {/each}
  </div>
</div>
<div class="inspector-row" hidden={!showsRow("dash", inspected)}>
  <span class="inspector-label">dash</span>
  <div class="line-style" role="group" aria-label="dash" data-part="dash">
    {#each LINE_DASHES as choice (choice)}
      <button type="button" class="sample" aria-label={choice} title={choice} aria-pressed={dash === choice ? "true" : "false"} use:keepsKeyboard onclick={() => inspected?.set("dash", choice)}>
        <svg viewBox="0 0 28 10" width="28" height="10" aria-hidden="true"
          ><line x1="2" y1="5" x2="26" y2="5" stroke-width={DASH_SAMPLE[choice]?.width} stroke-dasharray={DASH_SAMPLE[choice]?.dash} stroke-linecap={DASH_SAMPLE[choice]?.cap} /></svg
        >
      </button>
    {/each}
  </div>
</div>
{#each LINE_DECORATIONS as decoration (decoration)}
  <div class="inspector-row" hidden={!showsRow("decorations", inspected)}>
    <label class="inspector-label" for="popover-{decoration}" use:keepsLabelKeyboard={() => decorate(decoration, !decorations.includes(decoration))}>{decoration}</label>
    <input
      id="popover-{decoration}"
      data-part={decoration}
      type="checkbox"
      checked={decorations.includes(decoration)}
      use:keepsKeyboard
      onchange={(event) => decorate(decoration, event.currentTarget.checked)}
    />
  </div>
{/each}
