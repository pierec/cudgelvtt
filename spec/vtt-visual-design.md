# cudgelvtt — Look & feel

Status: **accepted** (2026-11-12): mock variant A chosen; scheduled as
milestone M5 in `spec/vtt-plan.md`. No product code has changed for this yet.

## Intent

The pages work but look like a wireframe. Before v1 the product should have a
visual identity: dark, textured, playful, in the DIY spirit of RPG zines and
old modules — moody, not corporate dark-mode.

## Direction: "threshold"

The product's own vocabulary is already evocative: an **obol** is the coin you
pay the ferryman to cross into the underworld; a **chamber** is where you end
up. The design language leans into that: the landing and join pages are the
*threshold* — candlelight, bone, ink, memento mori. The board itself stays
functional, but its chrome picks up the same palette and texture so the whole
product reads as one thing.

The reference art lives in `spec/design/` (see *Art corpus* below). The
taste cluster the original corpus implied: vanitas still lifes, mezzotint
blacks with small luminous figures, Beardsley/Clarke decadent ink line, dark
Italianate ruins.
Adjacent references for later hunting: Holbein's *Dance of Death* woodcuts,
emblem books (Alciato), Mörk Borg's punk energy, Cairn's restraint, TSR-era
module interiors.

## How we iterate (workflow)

- **I can see images.** The loop is: build, run the server, screenshot with
  Playwright (`tools/shots.py`) into the untracked `out/shots/`, then I read
  the PNG and critique my own work. The user opens the same files to check.
  Screenshots are regenerated on demand and never committed.
- **Concrete references beat adjectives.** Reference art lives at the top
  level of `spec/design/`. I can look at it.
- **Mock first, then in place.** Before Phase A started, standalone throwaway
  mocks in `spec/design/mocks/` (retired after the M5 review, decision 36) —
  one HTML file per surface, every state shown
  (landing: initial, error, obol reveal; join: initial, error; board: the
  chrome states) — explore the direction. **Variant A (`mock-a-*.html`) is
  the chosen reference**; the rejected variants B and C were removed and
  remain in git history. Mocks take fonts from Google Fonts
  via `<link>`, reference art by relative path, and follow the same copy and
  DOM contract as the real pages, so a good mock is convertible. After that we
  iterate on the real files and screenshot — no mockup tools.
- Desktop-first (a VTT is a desktop tool), but spot-check a narrow width so
  nothing breaks.

## Surfaces

| Surface | File | Current state |
|---|---|---|
| Landing (`GET /`) | `server/src/web/pages/landing.html` | bare forms: create, join, obol reveal |
| Join (`GET /c/{id}`) | `server/src/web/pages/join.html` | bare form: obol |
| Board shell | `server/src/web/pages/board_shell.html` | no styling — `h1` + `canvas`; **M3 builds the chrome in parallel** |

All pages are `#load`ed into the binary. The client is a Vite bundle built
from `client/` into `out/client/` (ADR 0031), and `/static/` picks the content
type by extension. `look.css` lives in `client/` and is bundled with the page
styles; woff2 and WebP assets are vendored there too, emitted under fixed
names, and served with `font/woff2` and `image/webp` cases.

## Tokens

One shared stylesheet, `look.css`, opened by a `:root` token block so the
board chrome can adopt the palette later without touching colors directly.
Set `color-scheme: dark` so native controls and scrollbars don't flash light.

Draft palette (iterate against screenshots):

| Token | Value | Use |
|---|---|---|
| `--void` | `#0c0908` | deepest black: vignette edges, art mats |
| `--ink` | `#171310` | page background, warm near-black |
| `--panel` | `#1f1a17` | raised panel background |
| `--bone` | `#e6dcc8` | primary text, parchment-bone |
| `--ash` | `#9a8f80` | secondary text, placeholders, hairline frames |
| `--flame` | `#d9a441` | interactive affordances: links, focus rings, hover, code/obol text |
| `--blood` | `#a62b1f` | **primary actions and emphasis** (see below); fills only, never text |
| `--wound` | `#d0574a` | error text: blood lifted to readable contrast |

Blood is present, not just an alarm color: primary buttons are blood with bone
text; the wordmark and active-tool treatments get blood accents. Blood is a
*fill* color: as text on `--panel` it measures 2.45:1, below WCAG AA's 4.5:1,
so error text uses `--wound` (iterate the exact value against screenshots, but
keep ≥4.5:1 on `--panel`). Errors appear in place where the user just acted,
so context disambiguates them from primary actions.

Type:

- Display: **Pirata One** (OFL, blackletter) for the `Cudgel VTT` wordmark,
  threshold headings, and the chamber name in the board header. Embed woff2
  via `#load`; fallback `Georgia, serif`. Pirata One's capital V reads as U
  ("Cudgel UTT", "The Iron Uault"), so the wordmark sets "Cudgel" in Pirata One
  and "VTT" in IM Fell small caps, letterspaced and a step smaller. Chamber
  names are user text: blackletter there is accepted as flavour, with the
  same V/U ambiguity.
- Body/forms: **IM Fell English** (OFL, roman and italic), embedded woff2
  alongside Pirata One; fallback `Georgia, 'Iowan Old Style', serif`.
- Obols, ids, codes: a monospace with character (candidate **Courier Prime**
  or **IBM Plex Mono**, both OFL, embedded), in `--flame`; the system mono
  looks out of place next to IM Fell.
- Board chrome controls favor **readability over style**: legible face,
  generous contrast, no texture inside inputs. IM Fell is for labels only;
  inputs and numbers use lining figures (the monospace), because IM Fell's
  old-style figures make values like "4" and "3" tiny.
- Native controls are themed: `accent-color: var(--flame)` for checkboxes,
  and a styled swatch for `<input type=color>`.

Texture and motif:

- Grain via an inline SVG `feTurbulence` data-URI (a few hundred bytes, no
  asset file), plus a soft `--void` vignette on threshold pages. At mock A's
  opacity the grain is nearly invisible in screenshots: commit to it
  (≈0.25) or drop it.
- The unifying motif is the **double-rule print border** from the Beardsley
  and Clarke plates: a hairline outer rule with a heavier inner rule, in
  `--ash` at low opacity. Panels, art mats, and dividers all use it — one
  motif everywhere, like module boxes.

Draft numeric anchors, all iterate-able against screenshots — none of them
load-bearing:

- Body 1rem/1.5; wordmark ≈3rem.
- Double rule (as in mock A, class `.dr`): `border: 1px solid` `--ash` at
  ~0.38 alpha, plus `outline: 2px solid` `--ash` at ~0.22 alpha with
  `outline-offset: -6px`, which draws the inner rule inside the box.
- Focus ring: 2px solid `--flame`, 2px offset.
- Corners square everywhere: the motif reads as a print box, not an app card.

## Phase A — threshold pages (centered design)

No overlap with M3; can start any time once this doc is accepted.

- Full-viewport layout, content in a single column centred horizontally and
  aligned to the top (decision 32). Landing and join share the ~26rem column
  (decision 39), which narrows with the viewport.
- Wordless above the doors, for mystery: the hero, then the Pirata One
  `Cudgel VTT` wordmark, then one entry panel, with no tagline or explanatory
  copy between them; the button labels carry the meaning. Wordless means no
  *prose*: field labels, button labels, the reveal and error text all stay,
  and the suite locates several of them by accessible name. Two exceptions: a
  gated creation step carries one short italic line in the chamber's voice
  under its title (decision 42), and the landing page closes with one short
  italic epigraph beneath the entry panel saying what the place is
  (decision 43).
- The column sits on a double-rule panel over the textured, vignetted
  background. **Layout reserves a hero-art slot above the wordmark** (empty in
  phase A, filled in phase C) so decoration doesn't force a redesign. The hero
  is the 4:3 vanitas at 24rem (decision 32); the entry panel and its buttons
  sit above the fold at 1440×900.
- The obol reveal ([UI-10b]) **replaces the panel's content** after creation —
  both forms are hidden; the chamber link is the way in. Hiding the forms is a
  one-line `landing.js` change, in scope for Phase A; [UI-10b] continues to
  cover the reveal and warning.
- The reveal is the product's signature moment — the coin for the ferryman —
  and gets the most presence on the page: the obol in its own small
  double-rule box, larger and letterspaced in `--flame` monospace, with a
  **Copy** button beside it ([UI-10c]); the one-time warning in `--bone`,
  not dimmed ash italic.
- Join page: the same hero art and `Cudgel VTT` wordmark as the landing page,
  then the chamber name as the display heading, then the enter form. Here the
  wordmark is smaller (~2rem, a `p`, slightly dimmed) and the chamber name is
  the page's `h1` at ~3rem.
- Errors ([UI-11]) appear in place under the offending form, in `--wound`.
- The hero is an oil painting in a language of ink and mezzotint; an optional
  light treatment (`sepia(.3) saturate(.7)`, or an `--ink` multiply overlay)
  ties it to the palette.

### Copy (verbatim — restyle, don't rewrite)

From the current pages; several strings are load-bearing for the executable
spec — the page object locates buttons, regions, and textboxes by accessible
name.

Landing:

- Wordmark: `Cudgel VTT`
- One panel: the join form on top, then a hairline divider reading "or", then
  the create form
- Join form: input with placeholder "OBOL" and `aria-label="Obol"`, no visible
  label; button "Enter the Chamber"
- Create form: no field, only the button "Open a New Chamber". The page names
  the chamber `The {Adjective} {Place}` ([UI-10d])
- Obol reveal: "Your chamber is …" (chamber link), "obol: …", button "Copy",
  "This obol opens the chamber. Share it with anyone you'd let in. It cannot
  be shown again."
- Errors: "This server holds no more chambers." · "That obol does not open this chamber." · generic: "Could not
  create the chamber. Try again." / "Could not join the chamber. Try again."
- Epigraph, beneath the entry panel and above the version footer: `A shared
  tabletop for the theatre of the mind. Bring the obol and take a seat: no
  ledger of names, no master over the table.`

Join page: heading is the chamber name; the same obol input and "Enter the
Chamber" button as the landing join form; same join error wording.

Name prompt (board, [UI-14]): label "Thy name", prefilled with nothing; the
member stays a lost soul (`Lost soul #K7QM`) until they answer. Error: "Enter a name of 1 to
40 characters."

### DOM contract

These hooks are consumed by `landing.js` / `join.js` and the BDD page object;
they survive any restyle, and mocks follow the same contract so a good mock is
convertible into the real page.

- Landing: `div.entry` holding `form#join` (action `/join`) and `form#create`
  (action `/chambers`); `landing.js` hides `.entry` when the reveal shows. The
  join page has a single unnamed `form.entry` posting to `/c/{id}/join`
- a `p[role="alert"][hidden]` inside every form
- input `name` attribute `obol` on the join forms (FormData serializes it);
  the create form has no input
- the reveal: `section[aria-label="obol"][hidden]` containing
  `a[data-chamber-link]`, `code[data-obol]` and a `button` named "Copy"
- the accessible names listed under *Copy*

## Phase B — board chrome (after M3 lands)

The board is a work surface: **readability first**. Canvas rendering (rooms,
corridors, object colors) is untouched — a separate conversation, post-v1 —
with one exception settled now, while M3 is still writing `canvas.js`: the
canvas **background is `--void` and the grid is `--ash` at low alpha**, as in
mock A, so the chrome never frames a white rectangle. M3 reads both from the
CSS custom properties rather than hardcoding them.

The surrounding chrome gets the threshold's palette and grain: dark textured
header and tool rail, a small `Cudgel VTT` wordmark and the chamber name in
Pirata One, active tool marked by a blood treatment instead of bare bold,
popover as a fixed-width inspector at the top right: a title row (`PLACING`
with a small blood mark echoing the active tool, or `SELECTED`), then labelled
rows in one fixed order (shape, size, fill or ink with its swatch grid,
weight, dash, label) and an actions footer under a hairline, rows that don't
apply being absent; reviewed through the `board-popover-*` screenshots.
Controls themselves stay crisp and high-contrast. **No DOM restructuring** —
class hooks and stylesheet only — so this never fights the canvas client work.
On the board, blood has one meaning: **the active tool** (solid blood). The
disconnected banner is a state, not a choice, so it is `--void` with a blood
rule and bone text rather than a second blood block. The resyncing indicator
and op notices are small hairline-bordered chips (ash and flame text).
Tools are labelled by their accessible names (`select`, `room`, …) alone;
hairline icons were tried and dropped for now (decision 33). Mock A's
abbreviations ("Sel", "Rm") are a placeholder and not to be built.

The chrome M3 builds: the header (chamber name, grid period, snap checkbox,
undo/redo, reset zoom, clear, and the roster; the wordmark links to the
landing page, and there is no share control, since the address bar holds the
chamber URL), the tool rail (select, pan, room, shape, corridor,
note, door, image), and the selection popover (width/height, label, shape,
fill color, delete/back), plus the disconnected banner, the resyncing
indicator, and transient op notices. Phase B styles all of these. Board-shell
mocks lay this chrome out plausibly; only palette, texture, and motif fidelity
are judged.

## Phase C — decoration

### Art corpus

Every work in use has a full-size source in `spec/design/` and optimized
WebP derivatives embedded in the client. Attribution, source URLs and the
public-domain record live in the root-level `NOTICE`.

The landing and join hero remains Evert Collier's vanitas with crowned skull,
globe and hourglass; its paper reads "HOMO EST SIMILIS BULLÆ". Its source is
`605544slsdl.jpg` ([Artvee](https://artvee.com/dl/a-skull-atop-a-jewelled-crown-an-astrological-globe-an-hourglass-a-book-a-shell-with-soap-bubbles-and-an-engraved-portrait-of-the-emperor-augustus-on-a-draped-table)), confirmed and recorded in `NOTICE`.

The threshold rivers use these twelve distinct John Dickson Batten works, in
this order on both landing and join. The left and right sets are disjoint;
repeating a set to make a loop does not add another work, and another crop of
the same work would not count as a distinct plate. Labels marked descriptive
are not invented official titles.

| River plate | Piece | Source scan |
|---|---|---|
| Left 1 | Open book in a dark wood (descriptive), *English Fairy Tales*, p.74; metadata dated 1892, source edition credited 1895 | [Commons](https://commons.wikimedia.org/wiki/File:Page_74_illustration_in_English_Fairy_Tales.png) |
| Left 2 | *A Warning to Children*, *More English Fairy Tales*, p.184 (1894) | [Commons](https://commons.wikimedia.org/wiki/File:Page_184_illustration_in_More_English_Fairy_Tales.png) |
| Left 3 | *Princess Labam*, frontispiece of *Indian Fairy Tales* (1892) | [Commons](https://commons.wikimedia.org/wiki/File:Frontispiece_of_Indian_Fairy_Tales_(1892).png) |
| Left 4 | Sea monster beneath the stars (descriptive), *More Celtic Fairy Tales*, p.198 (1895) | [Commons](https://commons.wikimedia.org/wiki/File:Page_198_illustration_in_More_Celtic_Fairy_Tales.png) |
| Left 5 | *The Crop of the Dragon's Teeth*, *The Book of Wonder Voyages*, p.55 (1919) | [Commons](https://commons.wikimedia.org/wiki/File:The_book_of_wonder_voyages_-_page_55_inset.png) |
| Left 6 | Lion, man and thorns (descriptive), *Europa's Fairy Book*, p.107 (1916) | [Commons](https://commons.wikimedia.org/wiki/File:Illustration_at_page_107_in_Europa%27s_Fairy_Book.png) |
| Right 1 | Figure at a cauldron (descriptive), *Indian Fairy Tales*, p.218 (1892) | [Commons](https://commons.wikimedia.org/wiki/File:Illustration_inset_at_page_218_of_Indian_Fairy_Tales_(1892).png) |
| Right 2 | The golden bird apparition (descriptive), frontispiece of *More Celtic Fairy Tales* (1894) | [Commons](https://commons.wikimedia.org/wiki/File:Frontispiece_in_More_Celtic_Fairy_Tales.png) |
| Right 3 | *The Flight of the Swan Maidens*, *The Book of Wonder Voyages*, p.173 (1919) | [Commons](https://commons.wikimedia.org/wiki/File:The_book_of_wonder_voyages_-_page_173_inset.png) |
| Right 4 | *Hasan Rejoins His Wife*, *The Book of Wonder Voyages*, p.175 (1919) | [Commons](https://commons.wikimedia.org/wiki/File:The_book_of_wonder_voyages_-_page_175_inset.png) |
| Right 5 | Figure before a dark doorway (descriptive), *Fairy Tales from the Arabian Nights*, p.147 (c.1915) | [Commons](https://commons.wikimedia.org/wiki/File:Fairy_tales_from_the_Arabian_nights_-_Batten_illustration_at_page_147.png) |
| Right 6 | The genie in Aladdin (descriptive), *Fairy Tales from the Arabian Nights*, p.410 (c.1915) | [Commons](https://commons.wikimedia.org/wiki/File:Fairy_tales_from_the_Arabian_nights_-_Batten_illustration_at_page_410.png) |

Commit the Batten source scans under `spec/design/threshold-rivers/`. Add
explicit per-work crop, resize and WebP commands to `tools/derive_art.sh`, not
a general asset pipeline. Each river derivative is 720×1200, a 3:5 plate with
more than 2× pixels at the maximum 281.6 CSS-pixel river width, stripped
of metadata and encoded in the existing WebP style. `NOTICE` maps every derivative to its
tracked source and records the title or descriptive label, book, page,
publication year and edition nuance, Batten's name and dates (1860–1932), the
stable source-page URL and the public-domain basis. Original publication no
later than 1919 puts the works in the US public domain, and life plus 70 years
puts them in the public domain in the EU and Poland; do not claim worldwide
status or treat the Collier notice as covering them.

The historical river placeholders are prototype evidence only. None ships,
even as a fallback. The rest of the original corpus (other vanitas, the
Daubigny pond, the Clarke plate, the Doodskop, the Romney mezzotint, the
courtyard photograph, the eagle-crest engraving) was removed on 2026-11-12 as
unused; it remains in git history.

### Placement

- **Landing and join hero:** the vanitas — the Latin caption is itself
  wordless mystery.
- **Favicon:** skull crop from the vanitas.
- **Threshold rivers:** the twelve Batten plates above, on landing and join
  only, as specified below.
- **Borders and dividers:** the CSS double rule only; no image ornaments.

Art is seasoning, not the meal: pages must read fine with images disabled.
Optimize and embed small WebP via `#load`.

### Threshold rivers

At `min-width: 64rem` (1024 px at the default root size) with
`prefers-reduced-motion: no-preference`, the landing page before and after the
obol reveal and the chamber login page show one fixed vertical river on each
side of the existing central column. The left river descends and the right
ascends, each through a seamless `240s linear infinite` CSS transform loop.
River width is `clamp(9.6rem, 16vw, 17.6rem)` and the near-black outer gutter is
`clamp(1rem, 1.75vw, 2rem)`. Subdued portrait plates have hairline separation;
there are no masks or vignettes. The Collier hero remains brighter and sharper.

Below 64rem or when reduced motion is preferred, both rivers disappear
entirely rather than becoming stationary art, and fetch no river assets. They
are `aria-hidden`, pointer-inert and contain no tabbables. They sit outside
document flow and behind the central content; unfolded privacy scrolls
normally beneath them. The central column, hero, existing DOM hooks, forms,
errors, reveal, payment step, source link, privacy disclosure and their
geometry and behavior stay unchanged. The board and rejoin overlay get no
rivers.

The loop travels exactly one set, however many copies coverage requires. Six
plates are not assumed to exceed every viewport height: unusually tall windows
must remain covered without gaps or a loop jump. A blocked image may leave a
quiet empty near-black side frame and separators, but the central content and
controls remain readable and usable; there is no placeholder or JavaScript
fallback.

River assets are local same-origin WebP, referenced from CSS so Vite emits
them and listed explicitly in `server/src/web/pages.odin`. Animation uses
transforms, not a JavaScript loop or continuous layout work. Keep full named
animation shorthands: Vite reduced the prototype's incomplete shorthand to
`animation: none`. There are no new dependencies, runtime art services or
external requests.

## Testing stance

Visual design is not behavior; the executable spec stays as-is. No new
scenarios for aesthetics ([UI-10b], [UI-11] already cover the behavioral
parts). Milestone gate is a **human screenshot review** of the three surfaces
plus the full BDD suite green. If a prettification change ever alters
behavior, that behavior gets a scenario first.

The rivers add no specification IDs, scenarios or step definitions. Existing
[UI-90c] copy and [UI-91] scenarios already cover same-origin requests on
landing, reveal and login, and the existing threshold scenarios remain the
interaction regression net. Review all `tools/shots.py` landing and join
states at the six built-in widths: initial, errors, reveal, danake initial,
pay, pay error and unfolded privacy. Add checks at 1920×1080, 1023/1024,
reduced motion, blocked images, and 1024×2160 and 1920×2160. Recheck 320/390
and horizontal overflow, and compare central crops with `main` at the same
states and sizes, allowing only dirty-build version text.

Check opposite motion, exact one-set loop boundaries, full tall-viewport
coverage, no river tabbables or pointer interception, no river requests while
hidden, no external requests and no continuous layout work in a quiet Chromium
sample. Watch one complete real-time 240-second loop and sanity-check motion
and reduced motion in Firefox and Chromium. Run the derivation script and
confirm byte-for-byte reproduction, verify all twelve `NOTICE` mappings, and
report actual final encoded weight rather than assuming the placeholder
weight. The normal checks, full acceptance suite and `make gate FINAL=1`
remain required.

Human review of final crops, prominence and motion is a kill gate: if the
rivers draw attention before the threshold forms, drop or rethink the
direction rather than making it louder. No static variant was built, so no
claim is made that motion beat static. Low-end GPU certification and broader
browser performance claims stay out of scope.

## Milestone

Scheduled as **M5 - Look & feel** in `spec/vtt-plan.md`, which holds the task
list. Phase A may proceed ahead of M3/M4 since it touches disjoint files
(modulo the `static_asset` extension in `pages.odin`); B waits for M3.

## Decisions taken (2025-11-11)

1. Display face: **Pirata One** (blackletter), embedded.
2. Blood is **present**: primary actions and emphasis, not errors only.
3. Threshold pages stay **wordless** — no tagline, more mystery.
4. The board values **readability over style**; the surrounding chrome may be
   stylish. Canvas rendering untouched pre-v1.

## Decisions taken (2026-11-11, iteration)

9. Wordmark reads **`Cudgel VTT`** (two words) on every surface.
10. Landing create and join are **two separate panels**, side-by-side when
    width permits, stacked otherwise.
11. Landing and join share the **same hero art** (the vanitas) and the same
    wordmark treatment.
12. Chamber name input has **no placeholder** (empty); a name generator is a
    v2 feature.
13. Field and button labels are **capitalized** ("Chamber name", "Chamber ID",
    "Thy name", "Obol", "Create chamber", "Join", "Enter").
14. The member name field reads **"Thy name"** — archaic, evocative,
    fits the threshold register. (Alternatives considered: "Moniker", "Alias",
    "Handle", "Nickname", "Your name".)

Note: changing these labels means the BDD page-object locators in
`tests/steps/chamber.py` (`chamber_name`, `join.name`, `join.obol`,
`landing.create`, `join.enter`) must be updated to the new accessible names
during Phase A — Playwright's `exact=True` is case-sensitive. The current
`placeholder="Untitled chamber"` is removed; the server-side default name
"Untitled chamber" ([CHAM] scenarios) is unaffected.

## Decisions taken (2026-11-11)

5. The obol reveal replaces **both forms** after creation; hiding them is a
   one-line `landing.js` change, in scope for Phase A.
6. Before Phase A, standalone mocks in `spec/design/mocks/` explore the
   direction; screenshots live in `spec/design/shots/`.
7. Corpus re-indexed to the committed files; full-size sources, optimized
   derivatives at embed time.
8. `look.css` and the woff2/WebP assets live in `client/` and are bundled into
   `out/client/` (ADR 0031), served via `static_asset` content-type cases.

## Decisions taken (2026-11-12)

15. **Mock variant A** (mezzotint/vanitas register) is the direction; its
    mocks are the reference for Phase A and B.
16. Body face is **IM Fell English**, embedded (resolves the open body-type
    choice).
17. The landing column widens to ~40rem for the side-by-side panels; the
    join page keeps a ~24rem column with a small wordmark above the chamber
    name heading.
18. Look & feel is **in v1**: milestone M5 in `spec/vtt-plan.md`.
19. The art corpus is cut to the **one piece in use**, the vanitas hero;
    mocks B and C and the unused art were removed (kept in git history).

## Decisions taken (2026-11-12, design review)

20. `--blood` is a fill color only; error text uses a lighter `--wound`
    (≥4.5:1 on `--panel`).
21. The wordmark sets "VTT" in IM Fell small caps beside a Pirata One
    "Cudgel", because Pirata One's V reads as U.
22. The landing hero is a wide band (~2.5:1) so both panels sit above the fold
    at 1440×900; the panels align to the top instead of stretching.
23. The obol reveal gets the most presence on the page: obol in its own
    double-rule box, larger and letterspaced, warning in bone, and a **Copy**
    button, specified as [UI-10c].
24. On the board, solid blood marks only the active tool; the disconnected
    banner is void with a blood rule.
25. Board inputs and numbers use lining figures; IM Fell is for labels.
    Native controls are themed (`accent-color`, color swatch).
26. Tools get hairline inline-SVG icons; abbreviations are not built.
27. The canvas background and grid colors (`--void`, `--ash` at low alpha) are
    settled; the rest of canvas rendering stays post-v1. They land in M5, not
    M3: the board stays light until then, because objects drawn for it lose
    their outlines and door labels on void.
28. Obols use an embedded monospace with character (Courier Prime or IBM
    Plex Mono, decided against screenshots).
29. Grain is committed to visibly (≈0.25) or dropped; the hero may get a light
    sepia/desaturate treatment. Both are judged in Phase C screenshots.

## Decisions taken (2026-11-12)

15. Joining takes the **obol alone** (spec v0.14): the landing join panel and
    the join page each hold one field, "Obol". The "Chamber ID" label of
    decision 13 is retired, and the error "No chamber has that id." with it.
16. "Thy name" (decision 14) moves to the **board's name prompt**; a member
    enters as a lost soul (`Lost soul #K7QM`) until they answer it.

## Decisions taken (2026-11-13, M5 review)

30. **The board canvas stays light**, a flat paper tone (`--paper`), with the
    grid in a dark token at low alpha. This supersedes decision 27: a void
    canvas limits the colors members can pick and hurts legibility, and
    usability comes first. The chrome around the canvas keeps the dark
    palette.
31. **No grain and no vignette.** Threshold pages and board chrome sit on a
    flat background color, as in the reference mocks. This settles decision
    29 by dropping the grain. The double-rule motif and the hero band stay.

## Decisions taken (2026-11-14, M5 screenshot review)

32. **The hero is a 4:3 vanitas at 24rem**, centred, cropped to show the skull
    on the inverted crown, at the same size and position on landing, the
    obol reveal and join. The threshold layout is top-aligned rather than
    centred vertically, and the landing forms stay above the fold at
    1440×900. This supersedes decision 22's wide band.
33. **No tool icons for now.** The tool rail shows the tool names only. This
    supersedes decision 26; icons may return once a set reads clearly at
    board size.
34. **Obols use Courier Prime**, settling decision 28.
35. **Board labels are small:** rooms, shapes and lines at 11, POIs at 10
    and close under their square; the size readout stays at 16. Labels
    annotate the map and should not compete with it.
36. **The mocks and screenshots are retired.** The pages built in M5 are now
    the reference, so the variant A mocks were removed from `spec/design/mocks/`
    (kept in git history), and review screenshots go to the untracked
    `out/shots/`.

## Decisions taken (2026-11-14, shortcuts)

37. **Key chips.** Each tool button with a key, and undo and redo, carry a small
    muted `kbd` chip after the label: a hairline box in `--ash`, set in the obol
    face at 0.7rem. On the pressed tool the chip takes the pale bone text of the
    button. Chips are `aria-hidden`; the shortcut is named by
    `aria-keyshortcuts`, and the accessible name stays the label.

## Decisions taken (2026-11-14, create panel)

38. The create panel has **no name field and no copy**, only a larger
    "Open a New Chamber" button centred in the panel; its label is in title
    case, unlike the labels of decision 13. The landing
    page generates `The {Adjective} {Place}` names ([UI-10d]), superseding 12;
    the server's "Untitled chamber" default stays for API callers.

39. **One entry panel.** The landing page merges join and create into one
    panel in the ~26rem column: the obol input and "Enter the Chamber" on top,
    an "or" divider, then "Open a New Chamber". Both buttons are full width and
    the same size. The join page's obol form matches it. The obol input has no
    visible label: a placeholder "OBOL" for sight and `aria-label="Obol"` for
    assistive technology, with the placeholder in `--ash` for contrast. This
    supersedes 10 and 17 and amends 38. In the narrower column, the revealed
    obol stays on one line at up to 1.3rem. The obol input is as tall as the
    buttons, and its text and placeholder are centred.

## Decisions taken (2026-11-24, narrow windows)

40. **The bars wrap.** On a desktop window too narrow for one row, the header
    and the tool bar continue their controls on further rows instead of
    scrolling sideways out of sight (spec v0.72, from 640 CSS px). Rows take
    a small row gap; the order is the natural one, except that reset zoom and
    help wrap together at the right, and so do rename, the roster count and
    the skull. The popover stays a fixed-width inspector at the top right,
    and it, the disconnected banner and the resyncing chip sit just below the
    bars' last row rather than at a fixed offset. At 800 px and wider the
    board looks exactly as before; this is checked by comparing screenshots
    with main.

## Decisions taken (2026-11-28, layer line)

41. **The popover's layer line.** Under the title, inside the title's hairline
    rule, one line in the italic body face in `--ash` names the layer
    (`beneath` or `atop`, spec v0.93). It never carries digits: IM Fell's
    old-style "1" reads like "ı".

## Decisions taken (2026-11-28, gated creation)

42. **Pay the Ferryman.** When the server gates creation (spec v0.94,
    `creation.mode = danake`), "Open a New Chamber" swaps the entry panel's
    content in place for a step titled "Pay the Ferryman": one italic
    explanation line in the chamber's voice, the danake field (placeholder
    "DANAKE", `aria-label="Danake"`, styled like the obol input), "Open the
    Chamber" as the primary button, and a quiet "Back". The panel keeps its
    size and position through the swap, and Back or Escape restores the
    join-or-open choice. A refused danake reads "The ferryman does not take
    that coin." in the join error's `role="alert"` style. This amends 3: the
    explanation line is the only prose inside the entry panel, and only on
    this step; the landing epigraph (43) sits outside it. Free mode's
    landing page is unchanged. The swap, the line and the narrow layout are reviewed through `tools/shots.py` screenshots, not
    scenarios.

## Decisions taken (2026-11-28, landing epigraph)

43. **The landing epigraph.** The landing page closes with one short italic
    line in the chamber's voice saying what the place is. It sits beneath the
    entry panel and above the version footer: a hairline rule broken by a
    dagger (†, hidden from assistive technology), then the line, centred in
    IM Fell italic, about 22rem wide with balanced wrapping. It is real text,
    not part of the wordmark heading's accessible name. It shows in the
    initial, error and Pay the Ferryman states and is hidden while the obol
    is revealed, so nothing competes with the one-time warning (23). Nothing
    above the panel moves for it. The panel stays above the fold where it did
    before; the epigraph and the version footer may fall below the fold on
    short or narrow viewports. The join page has no epigraph. "No master over
    the table" means no roles or permissions, not no GM. This amends 3 and
    42. It is reviewed through `tools/shots.py` screenshots, not scenarios.
44. **Note legend chips.** The legend at the foot of the note page shows each
    markup entry as a uniform chip: ink fill, bone text, a hairline border, set
    in the obol face at 0.78rem, no per-entry font, size or weight. The chips
    sit in one centered row at the default page width and wrap onto centered
    rows only on windows too narrow for it. It is reviewed through
    screenshots, not scenarios.

## Decisions taken (2026-11-29, frames)

45. **Board labels follow the 4-pixel unit.** Since the grid was fixed at
    10 world units and 4 CSS pixels per unit, room, line and image labels
    are drawn at 13 and POI labels at 12, which amends 35's 11 and 10. A
    frame's label is 1.2 times a room's, in the frame's own ink with the
    label halo and a small paper patch behind it, so the border never shows
    through, even between words; the border is always drawn whole. It is
    reviewed through `tools/shots.py` screenshots, not scenarios.

## Decisions taken (2026-11-29, board chrome)

46. **Zoom in the corner, notices in one stack.** The tool bar holds only the
    tools and snap to grid, and at 640 px it wraps to two rows with nothing
    pinned to the right. Help joins the header's member controls, before
    rename. Zoom is a 44 px-wide vertical group over the canvas's lower-left
    corner: "+", the percentage readout in the obol face on ink, "−", then a
    smaller "reset". Every notice shares one right-aligned column at the
    lower right, kept clear of the zoom group's width; refusals keep their
    flame-on-ink look and playful notices theirs. The popover stays above
    the stack. This supersedes 40's clause that reset zoom and help wrap
    together at the right; the rest of 40 stands. It is reviewed through
    `tools/shots.py` screenshots, not scenarios.

## Decisions taken (2026-11-29, tool bar columns)

47. **The tool bar keeps ranks.** Every control of the tool bar, the eight
    tools and snap to grid, has one common width, so when the bar wraps the
    controls line up in columns and the last row stays ragged on the left.
    Inside a tool button the name sits at the left and its key at the right,
    so the keys form a column too. Snap to grid is a toggle button, no longer
    a checkbox, and loses the gap that set it apart; its pressed state is
    quiet, never the blood fill of the active tool nor the flame fill of the
    lit skull, so the bar shows one loud fill. Spacing is tightened so the
    whole bar still fits on one row at 800 px. The top bar is unchanged. It is
    reviewed through `tools/shots.py` screenshots, at 800 px as well as the
    existing widths, not scenarios.

## Decisions taken (2026-11-30, snap label)

48. **The snap toggle says `snap`.** Its visible label reads `snap`, so that
    with its `X` chip it fits the common width of decision 47; its accessible
    name stays `snap to grid`. It is laid out like a tool, name at the left
    and key at the right. The bar still fits on one row at 800 px. It is
    reviewed through `tools/shots.py` screenshots, not scenarios.

## Decisions taken (2026-11-30, pressed look)

49. **One quiet pressed look.** Every pressed button on the board, the active
    tool, snap when on, the lit skull and the pressed weight and dash buttons
    of the popover, looks the same: a flame border and bone text, or a bone
    icon, over the button's usual ink, with no fill and no tint. The pressed
    tool bar buttons' key chips, snap's included, take a bone border and bone
    text. Hover stays a flame border with flame text, so pressed is told from
    hover by the text: clicking a button under the pointer turns its text from
    flame to bone, and in the tool bar its chip from ash to bone. A pressed
    button under the pointer keeps the pressed look exactly. The unlit
    skull's icon turns flame on hover like every other button. No colour is
    added. Flame marks affordance (hover, focus) and, through the border, the
    pressed state too; blood no longer appears in the board chrome except as
    the disconnected banner's rule. The costs are accepted: the active tool
    no longer grabs the eye on a busy board, snap when on looks like the active
    tool, so a fresh board shows two framed buttons, and a lit skull is a thin
    frame, easier to miss than the old flame block. This supersedes 24's
    solid blood on the active tool and the Tokens note that active-tool
    treatments get blood accents, widens 37's bone chip from the pressed tool
    to every pressed tool bar button, and supersedes 47's clause that the bar
    shows one loud fill. Layout, widths, the one-row fit at 800 px and the
    focus ring are unchanged. It is reviewed through the `tools/shots.py`
    surfaces `board-toolbar`, `board-toolbar-snap-hover` and
    `board-header-skull-lit`, not scenarios.

## Decisions taken (2026-11-30, POI icons)

50. **POI icons are quiet marks.** A POI may carry one of six icons: circle,
    square, triangle, diamond, star and cross, the cross being an X. On a rect
    or polygon POI the icon is a filled silhouette in ink over the fill,
    centered as a room's label is. It spans 75% of the box's shorter side, but
    at most 16 world units (64 px at 100%), so a large POI keeps a modest
    mark; the cap is in world units, so the icon zooms with its box and
    labels. Only where the fill is too dark for the ink, its contrast with
    the ink under the WCAG 3:1 minimum for graphics, does the icon get a paper
    halo, and a thin one: three fifths of a POI label's halo at every icon size.
    Fills with enough contrast get no halo at all. On a point POI the icon replaces
    the dot: about 16 px at every zoom, filled with the POI's colour and
    outlined in ink as the dot is. Every icon is drawn inside one circle,
    20 px across on a point, twice the dot's, which is also the point's
    outline for clicks and line ends; the star and triangle reach that circle
    and the circle, square and diamond sit inside it, so the pointed shapes
    are optically enlarged and do not read smaller. In the popover, an icon
    picker sits right after the shape picker: `none`, then the six symbols, as
    buttons with the pressed look of 49. Rejected after prototyping: a halo a
    quarter of the icon's size, which turned large POIs into stickers louder
    than room labels when zoomed out; a halo only as wide as a label's on
    every fill, which let a black icon vanish on a dark fill; a halo on every
    fill growing with the icon, an eighth of its size between 1× and 2× a
    label's halo, which the user found too heavy; two fifths of a label's halo on dark fills only, a tad too thin; 60% of the box with no cap;
    a black point icon; and a 16 px circle around a point's icon, which left
    the square and the triangle barely larger than the dot. It is reviewed
    through `tools/shots.py` surfaces of iconed POIs at 100%, zoomed out and
    zoomed in, and of the popover's icon picker, not scenarios.
## Decisions taken (2026-11-30, label markup)

51. **Labels use note markup in their own face.** Room, frame, POI, line and
    image labels keep their sans-serif body type, proportional measuring and
    paper halo. Heading levels use the notes' 1.5 and 1.2 size proportions and
    the 1.25 line height; a rule occupies one body line and spans the block's
    widest line. Every line is centred as one block. A multi-line line label
    sits on a paper patch that hides the path beneath it; a single-line label
    keeps its bare halo. A frame's later lines hang inside over its paper
    patch. Unmarked, tab-free single-line labels keep their previous pixels.
    The label editor grows with its source and shows no markup legend for now.
    Rule weight, halos, patches, the editor and the plain-label comparison are
    reviewed through `tools/shots.py` screenshots, not scenarios. This amends
    35 and 45.

## Decisions taken (2026-12-01, landing mode parity)

52. **One threshold in either creation mode.** Before creation begins, the
    landing page's entry panel and everything below it have the same size and
    position in free and danake modes at every viewport width; the inactive
    payment step contributes nothing to layout. The panel keeps its size and
    position through the choice/payment swap at desktop, at the reported
    1280 by 900 window and at the standard narrow width, 390 px. It uses
    comfortable, content-driven spacing, with the payment step's internal
    spacing tightened so its content fits without clipping, and never a fixed
    panel height. At extreme widths where wrapped payment content
    cannot fit comfortably, 320 px being the example used in review, it may
    grow to fit. A refused-danake alert may likewise grow the panel; decision
    42's stability guarantee covers the swap, not alert appearance. The
    existing focus, creation, refusal, Back and Escape behavior is unchanged.
    This amends 42. Parity, the swap, the narrow layout and the refused danake
    are reviewed through `tools/shots.py` screenshots, not scenarios: the
    review covers desktop, the reported 1280 by 900 window and the 390 px
    narrow width, and `tools/shots.py` gains a `landing-danake-initial`
    surface, the landing page in danake mode before creation begins, and a
    `landing-pay-error` surface, the pay step after a refused danake,
    alongside the existing `landing-initial` and `landing-pay` surfaces.

## Decisions taken (2026-12-01, threshold rivers)

53. **Batten art rivers.** Landing and chamber login gain two slow decorative
    rivers on wide screens, using the twelve distinct Batten plates and the
    left/right order in the art corpus. The spec-writer curated these twelve
    fantasy, mystery and danger works, and the user approved this specific
    selection; final crop, prominence and motion review remains a separate kill
    gate. The same sets serve both pages. The
    left descends and the right ascends; reduced motion and narrower windows
    hide both entirely. Outer margins, fixed positioning and the untouched
    central column and Collier hero follow the prototype, but its unattributed
    placeholders do not ship. Final sources, explicit reproducible derivation
    and independent per-work `NOTICE` records are required. This expands 19's
    one-piece corpus for the threshold and leaves 31's no-vignette rule and
    32's central geometry intact. The behavior, implementation constraints
    and review gates are in *Threshold rivers* and *Testing stance*; no
    specification statement, scenario, step or ADR is added.

54. **Keyhole crops, narrower rivers and warm tapestry framing.** The user's
    first visual review asked for a 20% narrower horizontal field of view, so
    each plate hints at the rest of its work like a glimpse through a keyhole.
    Every source crop keeps its previous height, y offset and centre, but only
    80% of its width; the derivative is therefore 720×1200 at a 3:5 ratio. The
    river width also reduces to 80% of its previous value, using
    `clamp(9.6rem, 16vw, 17.6rem)`. Outer gutters, the central column, order
    and animation are unchanged. The plates are warm, subdued and slightly
    sepia-toned to sit with the Collier hero rather than compete with it, and
    each river carries a vertical double-frame tapestry edge with no top or
    bottom decoration. This amends 53.
