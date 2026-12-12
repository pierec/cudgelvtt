<script lang="ts">
  import { POI_ICONS } from "../../domain/model";
  import { iconPath } from "../../render/icons";
  import { NO_ICON, propText, shownIcon } from "../../state/inspected";
  import type { Inspected } from "../../state/inspected";
  import { keepsKeyboard, shownValue } from "../fields";
  import { showsRow } from "../inspector";

  // The shape of a room or POI, and a POI's icon ([UI-92]).

  let { inspected }: { inspected: Inspected | undefined } = $props();

  const POLYGON = { value: "poly", text: "polygon" };
  const SHAPES: Record<string, readonly { value: string; text: string }[]> = {
    room: [{ value: "rect", text: "rect" }, { value: "ellipse", text: "ellipse" }, POLYGON],
    poi: [{ value: "point", text: "point" }, { value: "rect", text: "rect" }, { value: "ellipse", text: "ellipse" }, POLYGON],
  };
  const NO_SHAPES: readonly { value: string; text: string }[] = [];
  const ICON_CHOICES = [NO_ICON, ...POI_ICONS] as const;

  const shapes = $derived(SHAPES[inspected?.kind ?? ""] ?? NO_SHAPES);
  const picked = $derived(inspected ? shownIcon(inspected) : NO_ICON);
</script>

<div class="inspector-row" hidden={!showsRow("shape", inspected)}>
  <label class="inspector-label" for="popover-shape">shape</label>
  {#key shapes}<select id="popover-shape" data-part="shape" aria-label="shape" use:shownValue={inspected ? propText(inspected, "shape") : ""} onchange={(event) => inspected?.set("shape", event.currentTarget.value)}>
      {#each shapes as shape (shape.value)}
        <option value={shape.value}>{shape.text}</option>
      {/each}
    </select>{/key}
</div>
<div class="inspector-row" hidden={!showsRow("icon", inspected)}>
  <span class="inspector-label">icon</span>
  <div class="line-style poi-icons" role="group" aria-label="icon" data-part="icon">
    {#each ICON_CHOICES as icon (icon)}
      <button type="button" class="sample" aria-label={icon} title={icon} aria-pressed={picked === icon ? "true" : "false"} use:keepsKeyboard onclick={() => inspected?.set("icon", icon)}>
        <svg viewBox="-1.1 -1.1 2.2 2.2" width="14" height="14" aria-hidden="true"
          >{#if icon === NO_ICON}<line x1="-0.7" y1="0.7" x2="0.7" y2="-0.7" />{:else}<path d={iconPath(icon)} />{/if}</svg
        >
      </button>
    {/each}
  </div>
</div>
