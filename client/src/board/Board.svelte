<script lang="ts">
  import type { BoardStore } from "../state/board.svelte";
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

  let { store }: { store: BoardStore } = $props();
</script>

<TopBar {store} />
<Toolbar {store} />
<Popover {store} />
<NamePrompt {store} />
<RejoinDialog {store} />
<ConnectionStatus connection={store.connection} />
<Notices notices={store.notices} />
<PresenceNotices notices={store.presenceNotices} />
<Canvas {store} />
<NotePage {store} />
