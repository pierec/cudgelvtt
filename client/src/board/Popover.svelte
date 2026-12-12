<script lang="ts">
  import { onMount } from "svelte";
  import { isHexToolSize } from "../domain/hex";
  import { decorationsWith, LINE_DASHES, LINE_DECORATIONS, LINE_WEIGHTS, orderedDecorations, withDecorations } from "../domain/lines";
  import type { LineDecoration, PoiIcon } from "../domain/wire";
  import { LINE_WEIGHT_PIXELS } from "../render/style";
  import { defaultColorOf, defaultStyleOf, hexToolGuide, placedSizeOf, POI_ICONS, shapePatch, withIcon } from "../domain/model";
  import type { Style } from "../domain/model";
  import { iconOutline } from "../render/icons";
  import type { Chamber } from "../state/chamber.svelte";
  import { selectedObjects } from "../state/selected";
  import { TOOL_BEHAVIORS } from "../tools/behaviors";
  import type { Tool } from "../tools/context";
  import { colorGroupOf, colorsKey, isHexColor, loadColors, presetsOf, rememberColor, swatchColors } from "../state/colors";
  import { cleansText, growsToFit, keepsKeyboard, keepsLabelKeyboard, shownValue, typedValue } from "./fields";
  import { inspectorTitle, LAYER_TOOLTIPS } from "./inspector";

  // An inspector titled with what it edits ([UI-61]). While a placing tool is active it shows that tool's options,
  // whatever is selected, with the placed size while the tool's shape has a box ([UI-33], [UI-33b], [UI-33g]);
  // otherwise it is the popover of the selection: sizes, shape, fill color and label for a lone room or POI, a `point`
  // POI having no size ([UI-2b]) and any POI an icon ([UI-92]), the label for a lone image ([UI-29]), weight, dash,
  // decorations, color and label for a lone line ([UI-56], [UI-57], [UI-79], [UI-58]), weight, dash, color and label for
  // a lone frame ([FRAME-14]), and the reordering and delete buttons for any selection. A note's text and wrap live on its own page ([UI-42], [UI-46g]); a
  // swatch row under the color input shows the committed colors of its group followed by its presets: pastels for rooms
  // and POIs, inks for lines and frames ([UI-22b], [UI-22e], [UI-47], [UI-47e]). Under the title, the layer it draws
  // on: rooms beneath, everything else atop ([UI-85]).

  let { chamber }: { chamber: Chamber } = $props();

  const BOXED_KINDS = ["room", "poi"];
  const DEFAULT_PICKER_COLOR = "#000000";
  const POLYGON = { value: "poly", text: "polygon" };
  const SHAPES: Record<string, readonly { value: string; text: string }[]> = {
    room: [{ value: "rect", text: "rect" }, { value: "ellipse", text: "ellipse" }, POLYGON],
    poi: [{ value: "point", text: "point" }, { value: "rect", text: "rect" }, { value: "ellipse", text: "ellipse" }, POLYGON],
  };
  // Each weight's and dash's sample, drawn as the board draws it, in a 28 × 10 box.
  const DASH_SAMPLE: Record<string, { dash: string; cap: "butt" | "round"; width: number }> = {
    solid: { dash: "none", cap: "round", width: 1.5 },
    dashed: { dash: "7 5", cap: "butt", width: 1.5 },
    dotted: { dash: "0 6", cap: "round", width: 2 },
  };
  const NO_ICON = "none";
  const ICON_CHOICES = [NO_ICON, ...POI_ICONS] as const;
  const PLACED_SHAPES: Record<string, readonly string[]> = { room: ["rect", "ellipse"], poi: ["rect", "ellipse"] };

  let form: HTMLFormElement;
  let colorField: HTMLInputElement;

  const selected = $derived(selectedObjects(chamber.board.shown, chamber.selection.ids));
  const only = $derived(selected.length === 1 ? selected[0] : undefined);
  const current = $derived(only && (BOXED_KINDS.includes(only.kind) || only.kind === "hex" || only.kind === "line" || only.kind === "frame" || only.kind === "image") ? only : undefined);
  const toolKind = $derived(TOOL_BEHAVIORS[chamber.interaction.tool].inspects);
  const shownKind = $derived(toolKind ?? current?.kind);
  const fields = $derived(
    (toolKind ? { ...defaultStyleOf(toolKind), ...chamber.interaction.toolStyle() } : (current?.props ?? {})) as unknown as Record<string, unknown>,
  );

  const colorGroup = $derived(colorGroupOf(shownKind ?? ""));
  const presets = $derived(presetsOf(colorGroup));
  const colorKey = $derived(colorsKey(chamber.chamberPath, colorGroup));

  let committedColors = $derived(loadColors(chamber.storage, colorKey));
  let swatches = $derived(swatchColors(committedColors, presets));

  const defaultColor = $derived(shownKind && shownKind !== "image" ? defaultColorOf(shownKind) : undefined);
  const shapes = $derived(SHAPES[shownKind ?? ""] ?? []);
  const sized = $derived(
    toolKind ? (PLACED_SHAPES[toolKind] ?? []).includes(propText("shape")) : current !== undefined && BOXED_KINDS.includes(current.kind) && propText("shape") !== "point",
  );
  const size = $derived(
    toolKind === "room" || toolKind === "poi" ? placedSizeOf(toolKind, fields) : { w: current?.w ?? "", h: current?.h ?? "" },
  );
  const colorName = $derived(shownKind === "line" || shownKind === "frame" ? "ink" : "fill");
  const title = $derived(inspectorTitle(toolKind, selected.map((object) => object.kind)));

  function styleTool(change: Style): void {
    chamber.interaction.setToolStyle(chamber.interaction.tool, change);
  }

  // Choosing another tool first leaves the text field being typed in, while the popover still shows what it was typed
  // for, so its `change` commits there, once, as leaving the field would ([UI-100], [UI-100b]).
  function leaveTypedField(next: Tool): void {
    const field = document.activeElement;

    if (next !== chamber.interaction.tool && field instanceof HTMLElement && form.contains(field) && field.matches("input[type='text'], textarea")) {
      field.blur();
    }
  }

  onMount(() => chamber.interaction.toolChanged.on(({ tool }) => leaveTypedField(tool)));

  function shownFor(kinds: string, objectOnly = false): boolean {
    return shownKind !== undefined && !(objectOnly && toolKind) && kinds.split(" ").includes(shownKind);
  }

  function propText(name: string): string {
    return String(fields[name] ?? "");
  }

  function commitSize(field: "w" | "h", input: HTMLInputElement): void {
    const object = current;
    const value = Number(input.value.trim() === "" ? Number.NaN : input.value);
    const valid = Number.isFinite(value) && value > 0;

    if (toolKind && valid) {
      styleTool({ [field]: value });
    } else if (!toolKind && object && valid) {
      if (value !== object[field]) {
        chamber.edits.commitSize(object.id, field, value);
      }
    } else {
      input.value = String(size[field]);
    }
  }

  function commitHexSize(input: HTMLInputElement): void {
    const value = Number(input.value);
    const { orientation, size } = hexToolGuide(fields);

    if (isHexToolSize(value, orientation)) {
      styleTool({ size: value });
    } else {
      input.value = String(size);
    }
  }

  function commitProp(name: string, value: string): void {
    const object = current;

    if (toolKind) {
      styleTool({ [name]: value });
    } else if (object && value !== propText(name)) {
      chamber.edits.commitProps(object.id, { [name]: value });
    }
  }

  // Enter commits a label as it does a one-line field; Shift+Enter breaks the line.
  function commitLabelOnEnter(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }): void {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      commitProp("label", event.currentTarget.value);
    }
  }

  function decorated(decoration: LineDecoration): boolean {
    return orderedDecorations(fields.decorations).includes(decoration);
  }

  function commitDecoration(decoration: LineDecoration, on: boolean): void {
    const object = current;
    const decorations = decorationsWith(fields.decorations, decoration, on);

    if (toolKind) {
      styleTool({ decorations });
    } else if (object?.kind === "line" && on !== decorated(decoration)) {
      chamber.edits.patch(object, { props: withDecorations(object.props, decorations) });
    }
  }

  function commitShape(value: string): void {
    const object = current;

    if (toolKind) {
      styleTool({ shape: value });
    } else if (object && value !== propText("shape")) {
      chamber.edits.patch(object, shapePatch(object, value));
    }
  }

  function shownIcon(): string {
    return propText("icon") || NO_ICON;
  }

  function commitIcon(icon: string): void {
    const object = current;

    if (toolKind) {
      styleTool({ icon });
    } else if (object?.kind === "poi" && icon !== shownIcon()) {
      chamber.edits.patch(object, { props: withIcon(object.props, icon) });
    }
  }

  // An icon's sample as an SVG path in the unit circle around its centre.
  function iconPath(icon: PoiIcon): string {
    const outline = iconOutline(icon);

    if ("radius" in outline) {
      const r = outline.radius;

      return `M ${-r} 0 A ${r} ${r} 0 1 0 ${r} 0 A ${r} ${r} 0 1 0 ${-r} 0 Z`;
    }

    return `M ${outline.polygon.map((point) => `${point.x.toFixed(3)} ${point.y.toFixed(3)}`).join(" L ")} Z`;
  }

  function commitColor(color: string): void {
    const object = current;
    const stored = propText("color").toLowerCase();

    committedColors = rememberColor(chamber.storage, colorKey, color, presets);

    if (toolKind) {
      styleTool({ color });
    } else if (object && color !== stored) {
      chamber.edits.commitProps(object.id, { color });
    }
  }

  function pickSwatch(color: string): void {
    colorField.value = color;
    commitColor(color);
  }
</script>

<form bind:this={form} id="popover" class="dr" class:bare={!toolKind && !current} aria-label="properties" hidden={!toolKind && selected.length === 0} onsubmit={(event) => event.preventDefault()}>
  <div class="inspector-head">
    <h2 class="inspector-title" class:placing={toolKind !== undefined}>
      <span class="inspector-mode">{title.mode}</span>
      <span class="inspector-kind">{title.subject}</span>
    </h2>
    {#if title.layer}<p class="inspector-layer" title={LAYER_TOOLTIPS[title.layer]}>{title.layer}</p>{/if}
  </div>
  <div class="inspector-row" hidden={!shownFor("room poi")}>
    <label class="inspector-label" for="popover-shape">shape</label>
    {#key shapes}<select id="popover-shape" data-part="shape" aria-label="shape" use:shownValue={propText("shape")} onchange={(event) => commitShape(event.currentTarget.value)}>
        {#each shapes as shape (shape.value)}
          <option value={shape.value}>{shape.text}</option>
        {/each}
      </select>{/key}
  </div>
  <div class="inspector-row" hidden={!shownFor("poi")}>
    <span class="inspector-label">icon</span>
    <div class="line-style poi-icons" role="group" aria-label="icon" data-part="icon">
      {#each ICON_CHOICES as icon (icon)}
        <button type="button" class="sample" aria-label={icon} title={icon} aria-pressed={shownIcon() === icon ? "true" : "false"} use:keepsKeyboard onclick={() => commitIcon(icon)}>
          <svg viewBox="-1.1 -1.1 2.2 2.2" width="14" height="14" aria-hidden="true"
            >{#if icon === NO_ICON}<line x1="-0.7" y1="0.7" x2="0.7" y2="-0.7" />{:else}<path d={iconPath(icon)} />{/if}</svg
          >
        </button>
      {/each}
    </div>
  </div>
  <div class="inspector-row" hidden={!sized}>
    <span class="inspector-label">size</span>
    {#key toolKind ?? current?.id}<span class="inspector-size"
      ><label for="popover-w">w</label>
      <input id="popover-w" data-part="w" type="text" inputmode="decimal" size="6" use:typedValue={String(size.w)} onchange={(event) => commitSize("w", event.currentTarget)} />
      <label for="popover-h">h</label>
      <input id="popover-h" data-part="h" type="text" inputmode="decimal" size="6" use:typedValue={String(size.h)} onchange={(event) => commitSize("h", event.currentTarget)} /></span
    >{/key}
  </div>
  {#if toolKind === "hex"}
    <div class="inspector-row inspector-orientation">
      <label class="inspector-label" for="popover-orientation">orientation</label>
      <select id="popover-orientation" data-part="orientation" use:shownValue={propText("orientation")} onchange={(event) => commitProp("orientation", event.currentTarget.value)}>
        <option value="flat">flat-top</option>
        <option value="pointy">pointy-top</option>
      </select>
    </div>
    <div class="inspector-row">
      <label class="inspector-label" for="popover-hex-size">size</label>
      <input id="popover-hex-size" data-part="size" type="text" inputmode="decimal" size="6" use:typedValue={propText("size")} onchange={(event) => commitHexSize(event.currentTarget)} />
    </div>
  {/if}
  <div class="inspector-row" hidden={!shownFor("room hex poi line frame")}>
    <span class="inspector-label">{colorName}</span>
    <div class="inspector-color">
      <span class="inspector-pick">
        <input
          bind:this={colorField}
          id="popover-color"
          data-part="color"
          type="color"
          aria-label="color"
          use:shownValue={isHexColor(fields.color) ? fields.color.toLowerCase() : DEFAULT_PICKER_COLOR}
          onchange={(event) => commitColor(event.currentTarget.value.toLowerCase())}
        />
        {#if defaultColor}
          <button type="button" class="swatch" data-part="default-color" aria-label="default color" title="default color" style:background-color={defaultColor} onclick={() => pickSwatch(defaultColor)}>default color</button>
          <span class="inspector-hint" aria-hidden="true">default</span>
        {/if}
      </span>
      <ul data-part="recent-colors" aria-label="recent colors">
        {#each swatches as color (color)}
          <li><button type="button" class="swatch" aria-label={color} title={color} style:background-color={color} onclick={() => pickSwatch(color)}>{color}</button></li>
        {/each}
      </ul>
    </div>
  </div>
  <div class="inspector-row" hidden={!shownFor("line frame")}>
    <span class="inspector-label">weight</span>
    <div class="line-style" role="group" aria-label="weight" data-part="weight">
      {#each LINE_WEIGHTS as weight (weight)}
        <button type="button" class="sample" aria-label={weight} title={weight} aria-pressed={propText("weight") === weight ? "true" : "false"} use:keepsKeyboard onclick={() => commitProp("weight", weight)}>
          <svg viewBox="0 0 28 10" width="28" height="10" aria-hidden="true"><line x1="2" y1="5" x2="26" y2="5" stroke-width={LINE_WEIGHT_PIXELS[weight]} /></svg>
        </button>
      {/each}
    </div>
  </div>
  <div class="inspector-row" hidden={!shownFor("line frame")}>
    <span class="inspector-label">dash</span>
    <div class="line-style" role="group" aria-label="dash" data-part="dash">
      {#each LINE_DASHES as dash (dash)}
        <button type="button" class="sample" aria-label={dash} title={dash} aria-pressed={propText("dash") === dash ? "true" : "false"} use:keepsKeyboard onclick={() => commitProp("dash", dash)}>
          <svg viewBox="0 0 28 10" width="28" height="10" aria-hidden="true"
            ><line x1="2" y1="5" x2="26" y2="5" stroke-width={DASH_SAMPLE[dash]?.width} stroke-dasharray={DASH_SAMPLE[dash]?.dash} stroke-linecap={DASH_SAMPLE[dash]?.cap} /></svg
          >
        </button>
      {/each}
    </div>
  </div>
  {#each LINE_DECORATIONS as decoration (decoration)}
    <div class="inspector-row" hidden={!shownFor("line")}>
      <label class="inspector-label" for="popover-{decoration}" use:keepsLabelKeyboard={() => commitDecoration(decoration, !decorated(decoration))}>{decoration}</label>
      <input
        id="popover-{decoration}"
        data-part={decoration}
        type="checkbox"
        checked={decorated(decoration)}
        use:keepsKeyboard
        onchange={(event) => commitDecoration(decoration, event.currentTarget.checked)}
      />
    </div>
  {/each}
  <div class="inspector-row" hidden={!shownFor("room hex poi line image frame", true)}>
    <label class="inspector-label" for="popover-label">label</label>
    <textarea id="popover-label" class="inspector-text" data-part="label" rows="1" spellcheck="false" use:typedValue={propText("label")} use:cleansText use:growsToFit={propText("label")} onchange={(event) => commitProp("label", event.currentTarget.value)} onkeydown={commitLabelOnEnter}></textarea>
  </div>
  <div class="inspector-actions" data-part="actions" hidden={toolKind !== undefined}>
    <button type="button" data-part="front" use:keepsKeyboard onclick={() => chamber.edits.reorderSelection(true)}>front</button>
    <button type="button" data-part="back" use:keepsKeyboard onclick={() => chamber.edits.reorderSelection(false)}>back</button>
    <button type="button" class="inspector-delete" data-part="delete" use:keepsKeyboard onclick={() => chamber.edits.deleteSelection()}>delete</button>
  </div>
</form>
