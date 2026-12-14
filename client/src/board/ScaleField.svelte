<script lang="ts">
  import { committedScale, scaleText } from "../domain/scale";
  import type { Cell } from "../domain/scale";
  import type { Scale } from "../domain/wire";
  import { typedValue } from "./fields";
  import ScaleGlyph from "./ScaleGlyph.svelte";

  // One scale's field, holding `scale` as `<amount> <unit>`, blank when unset. Leaving it or Enter commits its text: a
  // changed scale or a cleared field goes to `commit`; text that is not a scale shows `scale` again and is `refused`
  // ([SCALE-28] to [SCALE-30]).

  let {
    cell,
    scale,
    placeholder = "",
    commit,
    refused,
  }: { cell: Cell; scale: Scale | null; placeholder?: string; commit: (scale: Scale | null) => void; refused: () => void } = $props();

  const shown = $derived(scale ? scaleText(scale) : "");

  function changed(input: HTMLInputElement): void {
    const outcome = committedScale(input.value, scale);

    if (outcome.kind === "unreadable") {
      input.value = shown;
      refused();
    } else if (outcome.kind === "changed") {
      commit(outcome.scale);
    }
  }
</script>

<span class="scale-field">
  <ScaleGlyph {cell} />
  <span class="scale-field-name" aria-hidden="true">{cell}</span>
  <input type="text" aria-label="{cell} scale" size="9" spellcheck="false" autocomplete="off" {placeholder} use:typedValue={shown} onchange={(event) => changed(event.currentTarget)} />
</span>
