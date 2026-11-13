<script lang="ts">
  import { GLYPHS } from "./icons";
  import type { Glyph } from "./icons";

  let { glyph }: { glyph: Glyph } = $props();
</script>

<svg class="icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d={GLYPHS[glyph]} /></svg>
