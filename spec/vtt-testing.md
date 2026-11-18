# VTT — Behavioral Test Stack

Companion to `./vtt-spec.md` (§TRACE). The scenarios in `tests/features/` are the executable definition of v1.

## Decisions

- **One Gherkin engine: pytest-bdd.** Feature files are the contract. There is no Gherkin runner for Odin, and writing one would be a distraction.
- **Two layers, one per scenario.**
  - `@http`: drives the real binary over HTTP and SSE, as a black box.
  - `@ui`: drives a real browser with Playwright (Python), observing the canvas only through `window.__vtt` ([UI-13]).
- **Selection tags.** Each feature file carries a tag named after itself (`@ops`, `@undo`; `ui.feature` uses `@interface` because `@ui` is a layer), so a change can run its feature file with a marker expression. `@slow` marks scenarios that wait on real time.
- **Black-box only.** Scenarios never read storage files or mint cookies. Time-based behavior uses config knobs in seconds. Invisible state is observed through the server's own surfaces: unloads, evictions, loads and storage writes through the metrics endpoint ([CONF-6]), truncation through the server's log lines, used as probes (see below). "No readable obol on disk" is a byte search of the data directory.
- **One server per scenario.** An Odin binary starts in milliseconds; a per-scenario server on a free port with a temporary `data_dir` isolates each scenario, and `xdist` runs scenarios on `BDD_WORKERS` workers (three by default). The server's standard error and standard output are captured together and shown on failure; standard output is also kept apart, so [CONF-4d] can assert it stays empty.
- **Server readiness and log level.** A started server is ready once its own process holds the listening socket (read from `/proc`) and answers, never from a log line, since `log_level` may silence it. Unless a scenario sets `log_level`, the harness runs the server at `debug`, so steps can wait on debug lines; `Given a server left at the default log level` opts out. Unless a scenario sets `metrics.enable`, the harness enables the metrics listener on a free `metrics.port` (`ServerProcess.metrics_port`); starting "in an empty directory" opts out, so [CONF-1] and [CONF-5] see no configuration at all. Log steps (`steps/server_log.py`) parse logfmt lines ([CONF-4]) and compare field values as written, quotes included.
- **The log in scenarios.** Which events the server logs, and their names, levels and fields, are not part of the spec (ADR 0043); Odin unit tests next to the code that logs them cover them. Scenarios cover only the log contract ([CONF-4] to [CONF-4g]), what is never logged ([CHAM-3g], [CHAM-4l]), and the reporting of lost ops ([PER-2f], [PER-7b]). Steps may wait on or probe log lines as sync points, such as `op_log_truncated`, with event names kept in step code (constants in `steps/server_log.py`); a scenario's text names the behavior, never an event.
- **Metrics in scenarios.** `steps/metrics.py` reads `GET /metrics` and parses the exposition. One server runs per scenario, so the server-wide aggregates speak for the scenario's chambers. Steps assert on deltas from the metrics read when the first `When` step begins (`Vtt.metrics_mark`): a chamber is unloaded, evicted or loaded once its counter rises, and stays when its counter holds for a second while `cudgelvtt_chambers_loaded` reads the expected count. "The chamber has been flushed" waits until ops written plus ops lost reach ops applied ([CONF-6c]).
- **Undefined steps fail.** There are no catch-all steps; pytest-bdd reports the first undefined step. A missing binary fails rather than skips.
- **Odin `core:testing` is a private inner loop.** Colocated `*_test.odin` files are encouraged for pure logic, but they are not part of the contract and never count as coverage.
- **Vitest is the client's inner loop.** `client/test/*.test.ts` covers the framework-free domain and the render layout and picking (ADR 0031), run by `make client-test` and the gate. Like the Odin unit tests, they are not part of the contract and never count as coverage.
- **SSE client:** hand-rolled parser (`sse.py`) fed by a raw socket read on a thread, exposing comment lines for [SYNC-5]. Raw sockets are what make `SO_LINGER 0` resets and `SO_RCVBUF` stalls possible. Plain requests (ops, join, uploads) use `httpx2`.
- **Async:** sync steps with threads for SSE readers. Introduce an anyio portal only if threads prove inadequate.
- **Traceability:** `tools/spec_coverage.py` parses the spec and features, joins `out/bdd-results.json` written by the last run, generates `acceptance.md`, and fails on any §TRACE violation. `--todo` lists IDs that are not green.
- **Client-only geometry ([ARCH-10]):** outlines, containment and line paths exist only in the client, so `room.feature` and `line.feature` assert them through the render list, never over HTTP.
- **Performance is observed, not gated.** `tools/perf.py` measures a generated megadungeon chamber outside the acceptance suite; the numbers in its report are observations, not assertions.

## Performance report

`make perf` runs `tools/perf.py`, which starts the real binary in a temporary data directory, creates one chamber and one member, seeds an original generated layout (rooms, POIs, notes, lines and two map images) in batches, then drives one browser tab. It times seeding, op responses, the first SSE snapshot and a graceful restart, then the browser's cold join, note edit, room drag, multi-select drag and pan frame intervals. Server RSS and loaded bytes come from `/proc` and `GET /metrics`; the browser is observed through `window.__vtt` ([UI-13]) and the `requestAnimationFrame` clock, with no product instrumentation.

The tool writes `out/perf/report.json` and `out/perf/report.md`, prints the Markdown report, and carries no pass/fail thresholds. `ARGS` passes its flags, as in `make perf ARGS='--rooms 320 1000 --repeats 2'`. It lives under `tools/`, not `tests/`, so pytest and the gate never collect it. Repeat a run on the same machine to compare numbers; the report names the commit, binary and platform.

## Layout

```
tests/
  conftest.py    # registers every steps/steps_*.py as a pytest plugin
  features/      # one file per spec section, tagged with its own name
  steps/
    conftest.py  # fixtures (server, vtt), hooks, result recording
    harness.py   # ServerProcess, eventually, approx, log search
    server_log.py  # logfmt parsing and searches of the server log
    metrics.py   # reading and parsing the metrics endpoint, delta assertions
    members.py   # Member, StreamConnection (SSE), Reply
    objects.py   # object and op builders
    vtt.py       # Vtt scenario context, nickname registry
    rx.py        # regex fragments and rx() pattern builder
    chamber.py   # Chamber page object (Playwright), the locator table, browser lifecycle
    fetch_probe.js  # init script wrapping fetch: op log, stream gate, delays, injected rejections
    steps_*.py   # step definitions, one module per feature file, plus steps_common
  transport/     # plain pytest checks of the patched odin-http (ADR 0008, 0013), run by `make test-transport` and the gate; not scenarios, no spec IDs
tools/
  spec_coverage.py
  step_lint.py   # make step-lint
  perf.py        # make perf; report-only megadungeon benchmark
```

pytest-bdd resolves step definitions only from the test module, conftests, and plugins, and one binder (`steps/test_features.py`) serves every feature file. So each `steps_*.py` is a plugin listed in `tests/conftest.py` (discovered by glob). Do not star-import between step modules.

## Adding steps

- A phrase used by two or more feature files belongs in `steps_common.py`; any other phrase belongs in the module named after its feature file (`steps_ops.py`, `steps_room_ui.py` for the `@ui` rules of `room.feature`).
- Build patterns with `rx("... {slot} ...", slot=QUOTED("nick"), ...)` from `steps/rx.py`. They are anchored full matches and cast their arguments. pytest-bdd binds the first match, so a loose pattern would silently shadow another.
- `make step-lint` (with `ARGS='--feature ops'` to narrow) reports undefined and ambiguous steps and any `@then` without an `assert` or `expect_*` call. `--shared` lists the phrases that span feature files.
- A `Then` asserts, directly or through a helper named `expect_*` that itself asserts.
- Phrases shared with `@ui` scenarios dispatch per member: `who in vtt.chamber_pages` sends that member's action through its `Chamber` page object (`steps/chamber.py`, typed in `Vtt` under `TYPE_CHECKING` so `@http` runs never import Playwright). Objects are always seeded over HTTP with `vtt.seed(...)`, and `vtt.await_echo(seq)` waits for the echo in every open browser model too.
- Cookies are stored by `steps/cookies.py` and sent explicitly, never dropped for expiry or `Secure`, so the server's own validation is what a CHAM-6 scenario tests (`member.cookies.forget() / tamper() / rebind(from_id, to_id)`).
- A `Then` that reads state which may still be arriving waits with `expect_eventually`; one that asserts absence or an exact count waits for the expected count, then settles, then re-reads.

## Step conventions

- Reuse an existing step phrasing before inventing one, and let parameters carry the variation.
- Actors are named people (Alice, Bob, Carol). "Alice joins" means joining with the obol and then taking the name Alice ([CHAM-4g]); a step about the name given at join ([CHAM-4f]) says so, as in "a newcomer joins". Objects have quoted nicknames that the step layer maps to generated ids.
- Coordinates are world units written `(x, y)`. Floating-point comparisons use a tolerance of 0.01 for values the server computes (effects) and for client geometry and render lists. A value the server merely echoes (snapshot, op event, model coordinates) is compared at 1e-9, so a lossy round trip such as 10.125 becoming 10.12 fails [OBJ-2].
- `Given a server configured with:` must precede any step that needs the server, so features using it have no Background that starts one.
- A `Then` step must assert. A step that only records or passes is a defect.
- "Alice adds ..." is an HTTP op from the test client. "Alice places ..." is a browser action: the note tool, a click, and Esc with no text, which yields one `add`; the step layer attaches the nickname to the resulting object.
- Pausing or delaying the event stream in `@ui` scenarios uses an init-script wrapper around `fetch`, since the client reads SSE through `fetch` and Playwright routing can't hold an unending stream.
- `@http` scenarios that reset a connection use `SO_LINGER 0`. Stalled-subscriber scenarios open the stream with a small `SO_RCVBUF`; a "large note" is about 60 KB.

## Browser harness

- One Chromium per test session and worker (Playwright's headless shell when installed, else the system binary; `VTT_CHROMIUM` to override; `VTT_HEADED=1` and `VTT_SLOWMO=<ms>` for debugging, which use the system binary), one browser context per member, closed with the scenario even after a failure. Members join by posting to the join endpoint, then to the rename endpoint, through the context's own request API, so the real HttpOnly cookie lands in the context with the member's name. A board for a member who already joined the current chamber over HTTP instead carries that member's session cookie, so it is the same member in a second tab; display names are unique among connected members.
- `window.__probe` is installed before any page script. It records every op and upload POST (body, order, start and end time, response `seq`), gates or drops the `/events` stream reader, delays op responses, and answers the next op with a synthetic `422 {error}` without reaching the server. The product never sees or depends on it.
- "During the gesture" means since `Vtt.begin_when`, which marks every open page. `await_seq(n)` returns when the event stream has delivered `seq` n to the page, because [UI-13] does not expose the applied `seq`.
- Gestures that end in a release settle by default; the others are raw. `settle()` waits until the tab's ops and uploads are answered and echoed; `barrier()` additionally waits for the model to stop changing and backs every negative or zero-count assertion.
- The client must use the page's `fetch` for ops and for the event stream. Op POSTs are also counted from the network, and `sent_ops` fails if the probe and the network disagree (for instance a client posting from a Worker).
- Clicks target `pick_point(id)`: the first of a line's path segment midpoints, the object's center, edge midpoints and corners inset about 3 px, outline vertices inset, and a coarse grid over the outline, that lies in the object's drawn outline (`outline`, or `radii` for an ellipse, else `corners`) and under no later `renderList` entry's drawn outline. `place_note` clicks the next free point of a lattice.

## UI contract for tests

The spec fixes screens and behaviors but no DOM ids, so the product must expose the following. The single locator table is `LOCATORS` in `tests/steps/chamber.py`; change a locator there, not in steps.

- **Canvas.** The first `<canvas>` hosts the board, at integer CSS-pixel offsets (checked once per page after the snapshot), and a new view starts at integer `view.x` and `view.y`. `window.__vtt.worldToScreen(x, y)` returns `{x, y}` in CSS pixels relative to the canvas's top-left corner, not the viewport. `renderList` entries carry `id`; `center` and `corners` are `{x, y}`; rooms and shapes carry `outline` (world `{x, y}` vertices) or, for an ellipse, `radii` `{x, y}` and no vertices; rooms, shapes, POIs and lines with a label carry `label` as `{text, x, y}`, the drawn text and the world point it is centered on; lines carry `ends` (their resolved end points, an Attached end at its object's center) and `path` as `{x, y}`, the drawn polyline clipped at attached outlines, with collinear vertices merged, so a straight run is one segment whatever the route. Resize handles are hit-testable at the object's corners. Vertex handles of the one selected `poly` room or shape sit at its `outline` vertices and edge handles at the middle of each edge of the outline; a label is grabbed at its render-list `{x, y}`; a line end is grabbed at its `ends` entry once the line is selected.
- **Size readout.** `window.__vtt.sizeReadout` is `{text, x, y}` (the drawn text and a world position next to the object) while a room or shape is drawn or resized, and `null` otherwise. "Holds … without releasing" presses, moves in steps to the target and stops with the button still down; the step returns without settling, and the following `Then` reads `sizeReadout` with `expect_eventually`, since the client may update it on the next frame. "Releases the mouse" lifts the button where it is, ending the gesture; it settles like any release. A scenario ending mid-gesture leaves the button down, and the page is closed with the scenario.
- **Polygon drawing.** `window.__vtt.drawing` is the list of world `{x, y}` vertices placed so far, snapped, while a polygon is being drawn with the room or shape tool, and `null` otherwise. "Clicks points ... with the room tool" selects the tool and clicks each point in turn; "presses Enter" and "presses Esc" send the key and settle; "double-clicks ... with the room tool" selects the tool and double-clicks.
- **Canvas pixels.** Image drawing ([UI-15c]) and POI fills ([UI-31]) are checked by reading the board canvas with `getImageData` at `worldToScreen` points scaled by `devicePixelRatio`, against a solid-color PNG fixture; images are same-origin, so the canvas stays readable. A pixel matches a color within 8 per channel, and the check retries until the image has loaded. A POI fill is read the same way, without a fixture. No other scenario reads pixels: geometry is asserted through the render list.
- **Seam values.** `tool` is one of `select`, `pan`, `room`, `shape`, `line`, `note`, `poi`, `paintbrush`. `selection` is an array of object ids (a Set or Map fails clearly). `notices` is a list, one entry per visible transient notice other than presence notices. `presenceNotices` is a list of `{status, name, text}`, one per visible presence notice; "sees a join notice naming X" passes when an entry has that `status`, `name` X and a `text` containing X, a rename notice's `text` also containing the old name, and "sees no presence notice" waits for the board to settle and a further second, then requires the list to be present and empty. `model.objects` may be an array, a map, or an id-keyed object. Gherkin says `POI` for the `poi` tool and kind; the button's accessible name is `POI`.
- **Buttons**, by exact accessible name: `pan`, `select`, `room`, `POI`, `note`, `line`, `shape`, `paintbrush`, `help`, `reset zoom`, `clear`; the toolbar, a `toolbar` named `tools`, has no `undo` or `redo` button. A tool button shows its key in an `aria-hidden` `kbd` chip and names it in `aria-keyshortcuts`; the accessible name stays the label ([UI-1e]). Undo and redo are pressed as Ctrl+Z and Ctrl+Shift+Z.
- **Help** ([UI-35]). The `help` button opens a modal `dialog` named `help` with a button `close`; Esc closes it too. Its text contains "Drop an image file on the canvas to add it". A `table` named `keyboard shortcuts` has one row per shortcut: the keys as `kbd` chips in the first cell, the action in the last; "the help lists K for A" passes when one row has a chip whose text is exactly K and an action containing A.
- **Top bar.** A `link` named `Cudgel VTT`, the wordmark, leads to `/`; "is on the landing page" waits for the path `/` and the `Open a New Chamber` button. Textboxes labelled `chamber name` and `grid`, always present and committing on Enter; a checkbox `snap`; a `button` whose accessible name is exactly `N connected`, the member count ([PRES-2]), which opens and closes the roster; while the roster is open, a list named `roster` with one `listitem` per connected member, whose text is exactly the member's display name and nothing else (no badges, counts or markers), and while it is closed no visible list of that name. Tests compare the trimmed texts for equality, and "Alice's roster shows ..." opens the roster first when it is closed.
- **Clear confirmation.** Either a native `window.confirm` (the harness answers it on request) or an in-page `alertdialog` with buttons `confirm` and `cancel`.
- **Popover** of the selected room or shape: inputs labelled `w`, `h` and `label`; a `select` or custom `combobox` named `shape` whose options (values, or `option` roles) are the preset shape names, never `poly` ([UI-2c]); an `<input type=color>` labelled `color`; buttons `front`, `back` and `delete`, available for any selected object ([OBJ-4d]). Inputs commit on Enter or blur. The popover of a selected POI or line also has the `label` input ([UI-29]) and the `color` input; a line's also has a `select` or custom `combobox` named `route` whose options are `straight` and `elbow`. "Types label ... in the popover" replaces the field's text and presses Enter; "the shape picker offers ..." and "the route picker offers ..." compare the option names, in order.
- **Swatch row.** After every color input, a `button` named `default color` holds the selected kind's default color, followed by a `list` named `recent colors` holds one `button` per remembered color, most recent first, each named by the color as lowercase `#rrggbb`. The list is present and empty when nothing is remembered. "Picks the fill color" sets the popover's color input to that value and commits it. "In another chamber" means a second board in the same browser context, so `localStorage` is shared.
- **Line drag.** "Drags with the line tool" presses at the first point, moves in steps, and releases at the second; a click without a drag adds nothing ([UI-24e]). "Drags the last end of ..." selects the line, then presses at that end's `ends` entry and releases at the target.
- **Polygon handles.** "Drags the vertex of ... at (x, y)" and "double-clicks the vertex of ..." require the point to be a vertex of the render-list `outline`, and "drags the edge handle of ... at (x, y)" requires it to be the middle of an edge, so a scenario naming a wrong point fails clearly.
- **Label drag.** "Drags the label of ... by (dx, dy)" presses at the label's render-list `{x, y}`, moves in steps and releases that offset away; the model's `label_at` is read from the object's `props`.
- **Images.** An image's file is fetched from `/c/{id}/img/{file}`; the harness records those responses.
- **Note editing.** The popover (the `form` named `properties`) of one selected note holds a `textbox` named `note text` with the note's text; editing means that field has the keyboard focus, and Esc ends the edit, keeps the text and the selection. "Opens X for editing" selects X alone, clicks into the field and moves the cursor to the end with Ctrl+End; "the note editor is open" means the field has the focus.
- **Note rendering.** A note's `renderList` entry carries `textWidth`, `textHeight` and `lines`; each line is `{text, width, height}`, with `heading: true`, `rule: true` or `bold` (a list of `[from, to]` character ranges, end exclusive) when it has them. "Draws the line X" requires a line whose text is exactly X and which is neither a heading, a rule, nor bold. A popover of one selected note has a `checkbox` named `wrap`.
- **Join form** (also inside the rejoin overlay, a `dialog` named `rejoin`): a textbox `Obol` (named by `aria-label`, with the placeholder "OBOL" and no visible label), button `Enter the Chamber`, and a `role=alert` element (other than the disconnected banner) that appears on failure. The landing page's join form has the same textbox and button.
- **Name prompt.** A `dialog` named `name` with a textbox `Thy name`, its visible label, that commits on Enter, and a `role=alert` inside it that appears when a name is refused; Esc dismisses it. A top-bar button `rename` opens it at any time. A browser's remembered display name is per browser context.
- **Connection states.** A `role=alert` containing "disconnected"; a `role=status` containing "resyncing".
- **Landing page.** Button `Open a New Chamber`; afterwards a `region` named `obol` holding the obol, text containing "cannot be shown again", and a button `Copy` that writes exactly the obol through `navigator.clipboard` (the harness grants clipboard permissions and reads it back; the clipboard is shared across contexts, so tests compare against the obol the scenario created).
