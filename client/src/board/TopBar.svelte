<script lang="ts">
  import { tick } from "svelte";
  import { ownName } from "../domain/model";
  import type { Chamber } from "../state/chamber.svelte";
  import { ChamberNameEdit } from "../state/chamber-name-edit";
  import ChamberScale from "./ChamberScale.svelte";
  import { cleansName, keepsKeyboard, typedValueKept } from "./fields";
  import HelpDialog from "./HelpDialog.svelte";
  import Roster from "./Roster.svelte";
  import UnconfirmedChip from "./UnconfirmedChip.svelte";

  let { chamber }: { chamber: Chamber } = $props();

  let helping = $state(false);
  let header: HTMLElement;
  let field: HTMLInputElement;
  let sizer: HTMLSpanElement;

  // The scale button sits before the member controls while they all fit on the chamber name field's row; when they do
  // not, it moves to a row of its own below, so the member controls stay beside the name field ([UI-80b], [UI-63]).
  function placeScale(): void {
    const rename = header.querySelector("#rename");
    if (!rename) return;

    header.classList.remove("scale-below");
    if (rename.getBoundingClientRect().top >= field.getBoundingClientRect().bottom) {
      header.classList.add("scale-below");
    }
  }

  $effect(() => {
    const placing = new ResizeObserver(placeScale);
    const button = header.querySelector("#scale");

    placing.observe(header);
    if (button) placing.observe(button);

    return () => placing.disconnect();
  });

  function twentyCharacterWidth(): number {
    field.style.flex = "none";
    field.style.minWidth = "0";
    field.style.maxWidth = "none";

    const width = field.offsetWidth;

    field.style.flex = "";

    return width;
  }

  // The field grows to its text and never below its 20-character width; the flex layout shrinks it to the room left.
  function fitField(): void {
    if (!field) return;

    const style = getComputedStyle(field);
    const frame = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    const least = twentyCharacterWidth();

    sizer.style.font = style.font;
    sizer.textContent = field.value;
    field.style.minWidth = `${least}px`;
    field.style.flexBasis = `${least}px`;
    field.style.maxWidth = `${Math.max(least, Math.ceil(sizer.getBoundingClientRect().width + frame + 2))}px`;
    placeScale();
  }

  $effect(() => {
    const name = chamber.sync.meta.name;

    document.title = name;
    void tick().then(fitField);
  });

  $effect(() => {
    let mounted = true;

    void document.fonts?.load('1.45rem "Pirata One"').then(
      () => {
        if (mounted) fitField();
      },
      () => {},
    );

    return () => {
      mounted = false;
    };
  });

  const nameEdit = $derived(new ChamberNameEdit(chamber.sync));

  function showName(name: string | null): void {
    if (name !== null) {
      field.value = name;
      fitField();
    }
  }
</script>

<header bind:this={header}>
  <a class="wordmark" href="/">Cudgel <span class="vtt">VTT</span></a>
  <span class="name-sizer" aria-hidden="true" bind:this={sizer}></span>
  <input
    id="chamber-name"
    type="text"
    aria-label="chamber name"
    size="20"
    title={chamber.sync.meta.name}
    bind:this={field}
    oninput={fitField}
    use:cleansName
    use:typedValueKept={{ value: String(chamber.sync.meta.name), keeps: () => nameEdit.keeps() }}
    onfocus={() => nameEdit.focused()}
    onchange={(event) => showName(nameEdit.changed(event.currentTarget.value))}
    onblur={(event) => {
      showName(nameEdit.left(event.currentTarget.value));
      void tick().then(fitField);
    }}
    onkeydown={(event) => {
      if (event.key === "Escape") showName(nameEdit.revert());
    }}
  />
  <ChamberScale {chamber} />
  <span class="member-controls">
    <UnconfirmedChip count={chamber.unconfirmedOps.count + chamber.imageAdds.count} />
    <button type="button" data-part="help" aria-haspopup="dialog" use:keepsKeyboard onclick={() => (helping = true)}>help</button>
    <button type="button" id="rename" onclick={() => chamber.naming.renameSelf(ownName(chamber.sync.model))}>rename</button>
    <Roster peers={chamber.sync.peers} dismissals={chamber.dismissals} />
    <button
      type="button"
      id="skull"
      aria-label="skull"
      aria-pressed={chamber.sync.meta.skull}
      onclick={() => chamber.sync.submitMeta({ skull: !chamber.sync.meta.skull })}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path class="bone" d="M12 2.5c-4.7 0-8 3.2-8 7.8 0 2.8 1.2 4.4 2.8 5.5v3.2h2v-2h2.4v2h2.4v-2H16v2h2v-3.2c1.6-1.1 2.8-2.7 2.8-5.5 0-4.6-3.3-7.8-8-7.8Z" />
        <circle class="hollow" cx="9" cy="10.7" r="1.8" />
        <circle class="hollow" cx="15" cy="10.7" r="1.8" />
        <path class="hollow" d="M12 13.4l-1.2 2h2.4z" />
      </svg>
    </button>
  </span>
</header>
<HelpDialog bind:open={helping} />
