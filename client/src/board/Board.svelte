<script lang="ts">
  import type { BoardStore } from "../state/board.svelte";
  import Canvas from "./Canvas.svelte";
  import ClearConfirmation from "./ClearConfirmation.svelte";
  import ConnectionStatus from "./ConnectionStatus.svelte";
  import NamePrompt from "./NamePrompt.svelte";
  import NoteEditor from "./NoteEditor.svelte";
  import Notices from "./Notices.svelte";
  import Popover from "./Popover.svelte";
  import RejoinDialog from "./RejoinDialog.svelte";
  import SharePanel from "./SharePanel.svelte";
  import Toolbar from "./Toolbar.svelte";
  import TopBar from "./TopBar.svelte";

  let { store }: { store: BoardStore } = $props();

  let sharing = $state(false);
  let clearing = $state(false);
</script>

<TopBar {store} onshare={() => (sharing = !sharing)} onclear={() => (clearing = true)} />
<Toolbar {store} />
<Popover {store} />
<SharePanel url={`${location.origin}${store.chamberPath}`} bind:open={sharing} />
<ClearConfirmation bind:open={clearing} onconfirm={() => store.clearBoard()} />
<NamePrompt {store} />
<RejoinDialog {store} />
<ConnectionStatus connection={store.connection} />
<Notices notices={store.notices} />
<Canvas {store} />
<NoteEditor {store} />
