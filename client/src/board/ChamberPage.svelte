<script lang="ts">
  import type { Chamber } from "../state/chamber.svelte";
  import Canvas from "./Canvas.svelte";
  import ConnectionStatus from "./ConnectionStatus.svelte";
  import NamePrompt from "./NamePrompt.svelte";
  import NotePage from "./NotePage.svelte";
  import Notices from "./Notices.svelte";
  import PresenceNotices from "./PresenceNotices.svelte";
  import Popover from "./Popover.svelte";
  import RejoinDialog from "./RejoinDialog.svelte";
  import Toolbar from "./Toolbar.svelte";
  import TopBar from "./TopBar.svelte";
  import type { ViewportSlot } from "./viewport";

  let { chamber }: { chamber: Chamber } = $props();

  const viewport: ViewportSlot = { current: null };
</script>

<TopBar {chamber} />
<Toolbar {chamber} {viewport} />
<Popover {chamber} />
<NamePrompt {chamber} />
<RejoinDialog {chamber} />
<ConnectionStatus connection={chamber.sync.connection} />
<Notices notices={chamber.notices.items} />
<PresenceNotices notices={chamber.playful.items} />
<Canvas {chamber} {viewport} />
<NotePage {chamber} {viewport} />
