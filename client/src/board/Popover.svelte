<script lang="ts">
  import { onMount } from "svelte";
  import { chamberScales, SCALE_UNREADABLE, sizeReading } from "../domain/scale";
  import type { Chamber } from "../state/chamber.svelte";
  import { inspectedObject, inspectedTool, propText } from "../state/inspected";
  import { selectedObjects } from "../state/selected";
  import { TOOL_BEHAVIORS } from "../tools/behaviors";
  import type { Tool } from "../tools/context";
  import { cleansText, growsToFit, keepsKeyboard, typedValue } from "./fields";
  import { inspectorTitle, LAYER_TOOLTIPS, showsRow } from "./inspector";
  import ColorRow from "./popover/ColorRow.svelte";
  import LineRows from "./popover/LineRows.svelte";
  import ScaleRows from "./popover/ScaleRows.svelte";
  import ShapeRows from "./popover/ShapeRows.svelte";
  import SizeRows from "./popover/SizeRows.svelte";

  // An inspector titled with what it edits ([UI-61]). While a placing tool is active it shows that tool's options,
  // whatever is selected, with the placed size while the tool's shape has a box ([UI-33], [UI-33b], [UI-33g]);
  // otherwise it is the popover of the selection: sizes, shape, fill color and label for a lone room or POI, a `point`
  // POI having no size ([UI-2b]) and any POI an icon ([UI-92]), the label for a lone image ([UI-29]), weight, dash,
  // decorations, color and label for a lone line ([UI-56], [UI-57], [UI-79], [UI-58]), weight, dash, color, scales and
  // label for a lone frame ([FRAME-14], [SCALE-34]), and the reordering and delete buttons for any selection. A note's
  // text and wrap live on its own page ([UI-42], [UI-46g]). Under the title, the layer it draws on: rooms beneath,
  // everything else atop ([UI-85]).

  let { chamber }: { chamber: Chamber } = $props();

  let form: HTMLFormElement;

  const selected = $derived(selectedObjects(chamber.board.shown, chamber.selection.ids));
  const only = $derived(selected.length === 1 ? selected[0] : undefined);
  const current = $derived(only && only.kind !== "note" ? only : undefined);
  const toolKind = $derived(TOOL_BEHAVIORS[chamber.interaction.tool].inspects);
  const scales = $derived(chamberScales(chamber.sync.meta));
  const inspected = $derived(
    toolKind
      ? inspectedTool(chamber.interaction, toolKind, scales)
      : current
        ? inspectedObject(chamber.edits, current, sizeReading(current, chamber.board.shown, scales))
        : undefined,
  );
  const title = $derived(inspectorTitle(toolKind, selected.map((object) => object.kind)));
  const label = $derived(inspected ? propText(inspected, "label") : "");

  // Choosing another tool first leaves the text field being typed in, while the popover still shows what it was typed
  // for, so its `change` commits there, once, as leaving the field would ([UI-100], [UI-100b]).
  function leaveTypedField(next: Tool): void {
    const field = document.activeElement;

    if (next !== chamber.interaction.tool && field instanceof HTMLElement && form.contains(field) && field.matches("input[type='text'], textarea")) {
      field.blur();
    }
  }

  onMount(() => chamber.interaction.toolChanged.on(({ tool }) => leaveTypedField(tool)));

  // Enter commits a label as it does a one-line field; Shift+Enter breaks the line.
  function commitLabelOnEnter(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }): void {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      inspected?.set("label", event.currentTarget.value);
    }
  }
</script>

<form bind:this={form} id="popover" class="dr" class:bare={!inspected} aria-label="properties" hidden={!toolKind && selected.length === 0} onsubmit={(event) => event.preventDefault()}>
  <div class="inspector-head">
    <h2 class="inspector-title" class:placing={toolKind !== undefined}>
      <span class="inspector-mode">{title.mode}</span>
      <span class="inspector-kind">{title.subject}</span>
    </h2>
    {#if title.layer}<p class="inspector-layer" title={LAYER_TOOLTIPS[title.layer]}>{title.layer}</p>{/if}
  </div>
  <ShapeRows {inspected} />
  <SizeRows {inspected} />
  <ColorRow {inspected} storage={chamber.storage} chamberPath={chamber.chamberPath} />
  <LineRows {inspected} />
  <ScaleRows {inspected} chamber={scales} refused={() => chamber.sync.refuse(SCALE_UNREADABLE)} />
  <div class="inspector-row" hidden={!showsRow("label", inspected)}>
    <label class="inspector-label" for="popover-label">label</label>
    <textarea id="popover-label" class="inspector-text" data-part="label" rows="1" spellcheck="false" use:typedValue={label} use:cleansText use:growsToFit={label} onchange={(event) => inspected?.set("label", event.currentTarget.value)} onkeydown={commitLabelOnEnter}></textarea>
  </div>
  <div class="inspector-actions" data-part="actions" hidden={toolKind !== undefined}>
    <button type="button" data-part="front" use:keepsKeyboard onclick={() => chamber.edits.reorderSelection(true)}>front</button>
    <button type="button" data-part="back" use:keepsKeyboard onclick={() => chamber.edits.reorderSelection(false)}>back</button>
    <button type="button" class="inspector-delete" data-part="delete" use:keepsKeyboard onclick={() => chamber.edits.deleteSelection()}>delete</button>
  </div>
</form>
