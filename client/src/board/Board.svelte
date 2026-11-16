<script lang="ts">
  import type { BoardStore } from "../state/board.svelte";
  import Canvas from "./Canvas.svelte";
  import ClearConfirmation from "./ClearConfirmation.svelte";
  import ConnectionStatus from "./ConnectionStatus.svelte";
  import NamePrompt from "./NamePrompt.svelte";
  import NoteEditor from "./NoteEditor.svelte";
  import Notices from "./Notices.svelte";
  import PresenceNotices from "./PresenceNotices.svelte";
  import Popover from "./Popover.svelte";
  import ReadingView from "./ReadingView.svelte";
  import RejoinDialog from "./RejoinDialog.svelte";
  import Toolbar from "./Toolbar.svelte";
  import TopBar from "./TopBar.svelte";

  let { store }: { store: BoardStore } = $props();

  let clearing = $state(false);
</script>

<TopBar {store} onclear={() => (clearing = true)} />
<Toolbar {store} />
<Popover {store} />
<ClearConfirmation bind:open={clearing} onconfirm={() => store.clearBoard()} />
<NamePrompt {store} />
<RejoinDialog {store} />
<ConnectionStatus connection={store.connection} />
<Notices notices={store.notices} />
<PresenceNotices notices={store.presenceNotices} />
<Canvas {store} />
<ReadingView {store} />
<NoteEditor {store} />
