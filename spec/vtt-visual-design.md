# Visual design

This document is the single source of truth for cudgelvtt's visual design. It
describes the **current** design and records the decisions behind it.
Cross-cutting visual decisions with architectural impact can also get a normal
ADR in `spec/adr/`, linked from the decision log.

## Direction

The pages should read as one thing: dark, textured in spirit, playful, in the
DIY mood of RPG zines and old modules. The tone is moody, not corporate
dark-mode.

The product's vocabulary sets the metaphor. An **obol** is the coin you pay the
ferryman to cross into the underworld; a **chamber** is where you end up. The
landing and join pages are the *threshold*: candlelight, bone, ink, memento
mori. The board itself stays a work surface, but its chrome picks up the same
palette and print-box motif so the whole product belongs together.

Reference art lives in `spec/design/`, and attribution, source URLs and
public-domain records live in `NOTICE`. The taste cluster includes vanitas
still lifes, mezzotint blacks with small luminous figures, Beardsley/Clarke
decadent ink line, and dark Italianate ruins. Adjacent references for later
hunting: Holbein's *Dance of Death* woodcuts, emblem books (Alciato), Mörk
Borg's punk energy, Cairn's restraint, and TSR-era module interiors.

## Current design

### Tokens

One shared stylesheet opens with a `:root` token block. `color-scheme: dark`
keeps native controls and scrollbars from flashing light. Threshold pages use
the dark tokens; the board canvas uses paper.

| Token | Value | Use |
|---|---|---|
| `--void` | `#0c0908` | deepest black: river background, banner background |
| `--ink` | `#171310` | page background, raised dark surfaces, board chrome |
| `--panel` | `#1f1a17` | raised panel background |
| `--bone` | `#e6dcc8` | primary text on dark surfaces |
| `--ash` | `#9a8f80` | secondary text, placeholders, hairline frames |
| `--flame` | `#d9a441` | interactive affordance: links, focus rings, hover, pressed borders, code/obol text |
| `--blood` | `#a62b1f` | primary actions and emphasis on threshold pages; a fill color |
| `--blood-deep` | `#8a2318` | deeper blood shade |
| `--wound` | `#d9645a` | error text: blood lifted to readable contrast on dark panels |
| `--paper` | `#efe8d8` | board canvas background |
| `--wet-ink` | `#b07d1e` | flame darkened to read on paper, for example an unconfirmed object rule |
| `--hairline` | `rgb(154 143 128 / 0.38)` | shared hairline border color |

Type tokens:

| Token | Value |
|---|---|
| `--display-face` | `"Pirata One", Georgia, serif` |
| `--body-face` | `"IM Fell English", Georgia, "Iowan Old Style", serif` |
| `--obol-face` | `"Courier Prime", ui-monospace, monospace` |

Color rules:

- Blood is a *fill* color, not text on dark panels. Error text uses `--wound`,
  which keeps readable contrast on `--panel`. Errors appear in place where the
  user just acted.
- On the board, flame marks affordance: hover, focus, and the border of a
  pressed state. Blood no longer appears in the board chrome except as the
  disconnected banner's rule.
- Board chrome favors readability over style: high contrast, crisp controls, no
  texture inside inputs.

Motif and layout anchors:

- The unifying motif is the **double-rule print border**: a hairline outer rule
  with a heavier inner rule, in `--ash` at low opacity. Panels, art mats and
  dividers use it. The outer rule is `1px solid rgb(154 143 128 / 0.38)` with an
  inner `2px solid rgb(154 143 128 / 0.22)` rule inset by `6px`.
- Focus ring: `2px solid var(--flame)` with `2px` offset.
- Corners are square everywhere.
- Threshold pages and board chrome sit on flat background color. There is no
  grain and no vignette.
- Body text is `1rem/1.5`. The wordmark is about `3rem`.

### Typography

- **Display:** Pirata One (OFL, blackletter), embedded as woff2, for the
  `Cudgel VTT` wordmark, threshold headings and the chamber name in the board
  header. Fallback: `Georgia, serif`. Pirata One's capital V reads as U, so the
  wordmark sets `Cudgel` in Pirata One and `VTT` in IM Fell small caps,
  letterspaced and a step smaller. Chamber names are user text; blackletter
  there is accepted as flavour, with the same V/U ambiguity.
- **Body/forms:** IM Fell English (OFL, roman and italic), embedded as woff2.
  Fallback: `Georgia, "Iowan Old Style", serif`.
- **Obols, ids, codes:** Courier Prime (OFL, embedded), in `--flame`. The
  system mono looks out of place next to IM Fell.
- **Board chrome controls** favor readability: IM Fell is for labels only;
  inputs and numbers use lining figures through the monospace, because IM
  Fell's old-style figures make values like `4` and `3` small.
- Native controls are themed: `accent-color: var(--flame)` for checkboxes and a
  styled swatch for `<input type=color>`.

### Layout and surfaces

#### Landing

The landing page is a threshold page. Content sits in one column, centred
horizontally and aligned to the top. The column is about `26rem` and narrows
with the viewport.

- **Hero:** the 4:3 vanitas hero at `24rem`, centred, cropped to show the skull
  on the inverted crown. It uses the same size and position on landing, the obol
  reveal and join.
- **Wordmark:** `Cudgel VTT`. `Cudgel` is in Pirata One; `VTT` is in IM Fell
  small caps, letterspaced and a step smaller.
- **Entry panel:** one double-rule panel. Before creation begins, the entry
  panel and everything below it have the same size and position in free and
  danake creation modes at every viewport width; the inactive payment step
  contributes nothing to layout.
- **Default state:** the obol input and `Enter the Chamber` on top, an `or`
  hairline divider, then `Open a New Chamber`. Both buttons are full width and
  the same size. The obol input has no visible label: placeholder `OBOL` and
  accessible name `Obol`. The placeholder is `--ash`. The obol input is as tall as
  the buttons, and its text and placeholder are centred.
- **Gated creation:** `Open a New Chamber` swaps the
  entry panel's content in place for a step titled `Pay the Ferryman`: one
  italic explanation line in the chamber's voice, the danake field
  (placeholder `DANAKE`, accessible name `Danake`, styled like the obol input),
  `Open the Chamber` as the primary button, and a quiet `Back`. The panel keeps
  its size and position through the swap. `Back` or `Escape` restores the
  join-or-open choice. A refused danake reads `The ferryman does not take that
  coin.` as an alert. The panel uses comfortable,
  content-driven spacing; the payment step's internal spacing is tightened so
  its content fits without clipping. At extreme widths where wrapped payment
  content cannot fit comfortably (320 px is the reviewed example), the panel may
  grow to fit. A refused-danake alert may likewise grow the panel; stability
  covers the swap, not alert appearance.
- **Obol reveal:** after creation, the reveal replaces the panel's content;
  both forms are hidden and the chamber link is the way in. The reveal is the
  signature moment: the obol in its own small double-rule box, larger and
  letterspaced in `--flame` monospace, with a `Copy` button beside it; the
  one-time warning in `--bone`, not dimmed. The revealed obol stays on one line
  at up to `1.3rem` in the narrower column.
- **Epigraph:** beneath the entry panel and above the version footer. A hairline
  rule broken by a dagger (`†`, hidden from assistive technology), then one
  short italic line in IM Fell, centred, about `22rem` wide with balanced
  wrapping. It is real text, not part of the wordmark heading's accessible
  name. It shows in the initial, error and Pay the Ferryman states and is hidden
  while the obol is revealed. Nothing above the panel moves for it. The panel
  stays above the fold where it did before; the epigraph and the version footer
  may fall below the fold on short or narrow viewports.
- **Errors:** in place under the offending form, in `--wound`, announced as an
  alert.

The landing page is wordless above the doors: no tagline between the hero, the
wordmark and the panel. The button labels, field labels, reveal and error text
remain. The gated creation explanation line and the landing epigraph are the
only prose on the threshold, and the epigraph sits outside the entry panel.

#### Join

The join page uses the same hero art and `Cudgel VTT` wordmark as the landing
page. The wordmark is smaller (about `2rem`, a `p`, slightly dimmed) and the
chamber name is the page's `h1` at about `3rem`. It has the same obol form and
`Enter the Chamber` button as the landing join form, in the same ~`26rem`
column. It has no epigraph.

#### Error page

The 404 and 500 error pages are threshold pages served as plain HTML, with no
script. They use the landing page's hero and full-size `Cudgel VTT` wordmark,
linking to the landing page, in the same ~`26rem` column, and have no rivers.
Beneath the wordmark sits one double-rule panel, centred: the status number on
a small, letterspaced line in `--ash` monospace, the message as the page's
`h1`, and a way back to the landing page in `--flame`. The wordmark is not a
heading here, and the panel is not an alert: the page is static from load. The
version line sits beneath the panel. There is no source link, no privacy
disclosure and no epigraph. The page never repeats the request's path.

#### Board

The board is a work surface. The canvas is a flat paper tone (`--paper`) with
the grid in a dark token at low alpha. The chrome around the canvas keeps the
dark palette. Canvas rendering (rooms, corridors, object colors) is separate
from the chrome styling.

Board labels follow the 4-pixel unit. Room, frame, line and image labels are
drawn at 13 and POI labels at 12. Frame labels are `1.2` times a room's, in the
frame's own ink with the label halo and a small paper patch behind it, so the
border never shows through. Labels use note markup in their own face: the
sans-serif body type, proportional measuring and paper halo remain; heading
levels use the notes' `1.5` and `1.2` size proportions and `1.25` line height; a
rule occupies one body line and spans the block's widest line; every line is
centred as one block. A multi-line line label sits on a paper patch that hides
the path beneath it; a single-line label keeps its bare halo. A frame's later
lines hang inside over its paper patch. Unmarked, tab-free single-line labels
keep their previous pixels. The label editor grows with its source and shows no
markup legend for now.

#### Copy

**Landing**

- Wordmark: `Cudgel VTT`
- One panel: join form on top, hairline divider reading `or`, then create form
- Join form: input with placeholder `OBOL` and accessible name `Obol`, no visible
  label; button `Enter the Chamber`
- Create form: no field, only the button `Open a New Chamber`
- Gated creation step: title `Pay the Ferryman`; explanation
  `No new chamber opens without the ferryman's coin.`; danake input with
  placeholder `DANAKE` and accessible name `Danake`; primary button `Open the
  Chamber`; quiet button `Back`
- Obol reveal: `Your chamber is ` (chamber link), warning
  `This obol opens the chamber. Share it with anyone you'd let in. It cannot be shown again.`,
  the obol, and button `Copy`
- Errors: `This server holds no more chambers.` ·
  `That obol does not open this chamber.` ·
  `The ferryman does not take that coin.` · generic:
  `Could not create the chamber. Try again.` /
  `Could not join the chamber. Try again.`
- Epigraph, beneath the entry panel and above the version footer:
  `A shared tabletop for the theatre of the mind. Bring the obol and take a seat: no ledger of names, no master over the table.`

**Join page**

- Heading: the chamber name
- Same obol input and `Enter the Chamber` button as the landing join form
- Same join error wording

**Error pages**

- 404: status line `404`; heading `A dead end. This path leads nowhere.`;
  document title `A dead end · Cudgel VTT`
- 500: status line `500`; heading
  `The chamber will not open. Try again in a moment.`; document title
  `The chamber will not open · Cudgel VTT`
- Both: link `Return to the threshold`, to the landing page
- The same page and copy serve both 404 codes

**Name prompt (board)**

- Label: `Thy name`
- Prefilled with nothing; the member stays a lost soul (`Lost soul #K7QM`) until
  they answer
- Error: `Enter a name of 1 to 40 characters.`

### Board chrome

The board chrome uses the threshold palette and print-box motif. Controls stay
crisp and high-contrast.

#### Header

The header contains the `Cudgel VTT` wordmark linking to the landing page, the
editable chamber name, and member controls. The chamber name is in Pirata One.
The member controls are: the unconfirmed-ops chip, `help`, `rename`, the roster
count, and the skull button. There is no share control; the address bar holds
the chamber URL.

#### Tool bar

The tool bar holds only the tools and snap to grid. Tools are labelled by their
accessible names alone. Hairline icons were tried and dropped for now.

Every tool button with a key carries a small muted `kbd` chip after the label: a
hairline box in `--ash`, set in the obol face at `0.7rem`. Chips are visual only; shortcuts remain available to assistive technology, and
the accessible name stays the label.

Every control in the tool bar has one common width. When the bar wraps, controls
line up in columns and the last row stays ragged on the left. Inside a tool
button the name sits at the left and its key at the right, so keys form a
column.

Snap to grid is a toggle button, not a checkbox. Its visible label reads
`snap`; its accessible name stays `snap to grid`. It is laid out like a tool,
name at the left and key at the right, with its `X` chip.

#### Pressed and hover states

Every pressed button on the board - the active tool, snap when on, the lit
skull, and the pressed weight and dash buttons in the popover - looks the same:
a flame border and bone text, or a bone icon, over the button's usual ink, with
no fill and no tint. Pressed tool bar buttons' key chips, including snap's, take
a bone border and bone text.

Hover stays a flame border with flame text, so pressed is told from hover by the
text: clicking a button under the pointer turns its text from flame to bone,
and in the tool bar its chip from ash to bone. A pressed button under the
pointer keeps the pressed look exactly. The unlit skull's icon turns flame on
hover like every other button.

Flame marks affordance (hover, focus) and, through the border, the pressed
state. Blood no longer appears in the board chrome except as the disconnected
banner's rule.

#### Zoom, notices and overlays

Zoom is a 44 px-wide vertical group over the canvas's lower-left corner: `+`,
the percentage readout in the obol face on ink, `−`, then a smaller `reset`.
The group is labelled `zoom`; buttons are labelled `zoom +`, `zoom -` and
`reset zoom`.

Every notice shares one right-aligned column at the lower right, kept clear of
the zoom group's width. Refusals keep their flame-on-ink look and playful
notices keep theirs. The popover stays above the stack. The notices list is labelled `notices` and announced politely.

The disconnected banner is a state, not a choice: `--void` with a blood rule and
bone text. The resyncing indicator and op notices are small hairline-bordered
chips.

#### Popover

The popover is a fixed-width inspector at the top right. Its title row shows
the mode (`placing` or
`selected`) and subject. Under the title, inside the title's hairline rule, one
line in the italic body face in `--ash` names the layer: `beneath` or `atop`.
It never carries digits.

Rows appear in one fixed order: shape, icon, size, fill or ink with its swatch
grid, weight, dash, decorations, label. Rows that do not apply are absent. The
actions footer has `front`, `back` and `delete` for a selection; it is hidden
while a placing tool is active.

For POIs, the icon picker sits right after the shape picker: `none`, then
`circle`, `square`, `triangle`, `diamond`, `star` and `cross` (the cross is an
X). Icon buttons use the pressed look.

#### Narrow windows

On a desktop window too narrow for one row, the header and the tool bar continue
their controls on further rows instead of scrolling sideways. Rows take a small
row gap. The order is natural, except rename, the roster count and the skull
wrap together. The popover, disconnected banner and resyncing chip sit just
below the bars' last row rather than at a fixed offset.

At 640 px the tool bar wraps to two rows with nothing pinned to the right. At
800 px and wider the board looks exactly as before. Spacing is tightened so the
whole bar still fits on one row at 800 px.

### Art, assets, and rivers

Art is seasoning, not the meal: pages must read fine with images disabled.
Assets are local, optimized and embedded; there are no runtime art services or
external requests.

#### Art corpus

Every work in use has a full-size source in `spec/design/` and optimized WebP
derivatives. Attribution, source URLs and the public-domain record live in
`NOTICE`.

The landing and join hero is Evert Collier's vanitas with crowned skull, globe
and hourglass; its paper reads `HOMO EST SIMILIS BULLÆ`. Its source is
`605544slsdl.jpg` ([Artvee](https://artvee.com/dl/a-skull-atop-a-jewelled-crown-an-astrological-globe-an-hourglass-a-book-a-shell-with-soap-bubbles-and-an-engraved-portrait-of-the-emperor-augustus-on-a-draped-table)),
confirmed and recorded in `NOTICE`. The favicon is a skull crop from the
vanitas. Borders and dividers use the CSS double rule only; no image ornaments.

The threshold rivers use twelve distinct John Dickson Batten works, in this
order on both landing and join. The left and right sets are disjoint; repeating
a set to make a loop does not add another work, and another crop of the same
work would not count as a distinct plate. Labels marked descriptive are not
invented official titles.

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

Batten source scans live in `spec/design/threshold-rivers/`. Each river
derivative is a 720×1200, 3:5 plate. Each source crop keeps its height, y offset
and centre, but only 80% of its width, giving a 20% narrower horizontal field of
view, like a glimpse through a keyhole.

`NOTICE` maps every derivative to its tracked source and records the title or
descriptive label, book, page, publication year and edition nuance, Batten's
name and dates (1860–1932), the stable source-page URL and the public-domain
basis. Original publication no later than 1919 puts the works in the US public
domain, and life plus 70 years puts them in the public domain in the EU and
Poland; do not claim worldwide status or treat the Collier notice as covering
them.

#### Threshold rivers

At `min-width: 64rem` (1024 px at the default root size) with
`prefers-reduced-motion: no-preference`, the landing page before and after the
obol reveal and the chamber login page show one fixed vertical river on each
side of the existing central column. The board and rejoin overlay get no
rivers.

The left river descends and the right ascends, each through a seamless
`240s linear infinite` CSS transform loop. The loop travels exactly one set,
however many copies coverage requires. Six plates are not assumed to exceed
every viewport height; unusually tall windows must remain covered without gaps
or a loop jump.

River width is `clamp(9.6rem, 16vw, 17.6rem)` and the near-black outer gutter
is `clamp(1rem, 1.75vw, 2rem)`. Plates are warm, subdued and slightly
sepia-toned to sit with the Collier hero rather than compete with it. They have
hairline separation; there are no masks or vignettes. Each river carries a
vertical double-frame tapestry edge with no top or bottom decoration. The
Collier hero remains brighter and sharper.

Below 64rem or when reduced motion is preferred, both rivers disappear
entirely rather than becoming stationary art, and fetch no river assets. They
are hidden from assistive technology, pointer-inert and contain no tabbables. They sit outside
document flow and behind the central content; unfolded privacy scrolls normally
beneath them.

The central column, hero, existing DOM hooks, forms, errors, reveal, payment
step, source link, privacy disclosure and their geometry and behavior stay
unchanged. A blocked image may leave a quiet empty near-black side frame and
separators, but the central content and controls remain readable and usable;
there is no placeholder or JavaScript fallback.

### Motion and accessibility

- `:root` sets `color-scheme: dark`.
- Focus ring: `2px solid var(--flame)` with `2px` offset.
- Threshold rivers animate only at `min-width: 64rem` and
  `prefers-reduced-motion: no-preference`; below that breakpoint or when reduced
  motion is preferred, both rivers disappear entirely and fetch no river assets.
  Animation uses CSS transforms.
- River containers are hidden from assistive technology, pointer-inert and contain no tabbables.
- Key chips are visual only; shortcuts remain available to assistive technology,
  and accessible names stay the label.
- Notices are labelled `notices` and announced politely.
- Pressed board buttons are distinguished by a flame border and bone text/icon
  rather than fill; hover uses flame text. A pressed button under the pointer
  keeps the pressed look.
- Board chrome favors readability: high contrast, crisp controls, no texture
  inside inputs; IM Fell is for labels only, while inputs and numbers use lining
  figures.

### Review and testing stance

Visual design is reviewed through screenshots, not by adding aesthetic
scenarios. The executable spec stays as-is unless a visual change alters
behavior; if it does, that behavior gets a scenario first.

Review desktop-first, then spot-check narrow widths. For the threshold, review
landing and join in their main states: initial, errors, obol reveal, danake
initial, Pay the Ferryman, pay error and unfolded privacy. For threshold
rivers, review at 1920×1080, 1023/1024, reduced motion, blocked images,
1024×2160 and 1920×2160; recheck 320/390 and horizontal overflow. Confirm the
central column and threshold forms stay unchanged.

**River checks:** opposite motion, exact one-set loop boundaries, full
tall-viewport coverage, rivers hidden and inert below the breakpoint or with
reduced motion, no external requests, and a smooth full loop with no visible
jump.

Human review of final crops, prominence and motion is a kill gate: if the rivers
draw attention before the threshold forms, drop or rethink the direction rather
than making it louder. No static variant was built, so no claim is made that
motion beat static. Low-end GPU certification and broader browser performance
claims stay out of scope.

## Decision log

Chronological record of visual design decisions. IDs are stable; the second
15/16 pair was renumbered to 55/56 to resolve a collision. Statuses: Accepted,
Superseded, or Amended.

### 1. Pirata One display face (2025-11-11) — Accepted

- **Decision:** Use Pirata One (blackletter), embedded, as the display face.
- **Context:** The threshold needs a distinctive, moody display face.
- **Consequences:** Pirata One is used for the wordmark, threshold headings and
  board chamber name. Its capital V reads as U, which later drove decision 21.

### 2. Blood is present (2025-11-11) — Amended

- **Decision:** Blood is present as primary actions and emphasis, not errors
  only.
- **Context:** The palette needed a strong accent beyond alarm/error use.
- **Consequences:** Primary buttons use blood fills with bone text. Decision 20
  constrained blood to fills; decision 49 removed blood from board chrome except
  the disconnected banner rule. Amended by 20, 49.

### 3. Threshold pages stay wordless (2025-11-11) — Amended

- **Decision:** Threshold pages stay wordless — no tagline, more mystery.
- **Context:** The threshold should feel like a crossing, not a landing page.
- **Consequences:** No tagline or explanatory copy between hero, wordmark and
  panel. Field labels, button labels, reveal and error text remain. Amended by
  42 (gated creation explanation line inside the entry panel) and 43 (landing
  epigraph beneath the entry panel).

### 4. Board readability over style (2025-11-11) — Accepted

- **Decision:** The board values readability over style; the surrounding chrome
  may be stylish. Canvas rendering is untouched pre-v1 except settled chrome
  integration points.
- **Context:** The board is a work surface; style must not harm legibility.
- **Consequences:** Chrome can carry the threshold palette and motif, while
  controls stay crisp and high-contrast.

### 5. Obol reveal replaces forms (2026-11-11) — Accepted

- **Decision:** The obol reveal replaces both forms after creation.
- **Context:** The reveal is the signature moment and should not compete with
  the create/join forms.
- **Consequences:** After creation, the entry panel is hidden and the reveal is
  shown.

### 6. Mock-first workflow (2026-11-11) — Superseded

- **Decision:** Before threshold implementation, standalone mocks in
  `spec/design/mocks/` explore the direction; screenshots live in
  `spec/design/shots/`.
- **Context:** Concrete references beat adjectives; mocks allowed fast visual
  iteration.
- **Consequences:** Variant A became the reference. Superseded by 36: mocks and
  review screenshots were retired; the built pages became the reference.

### 7. Corpus re-indexed to committed files (2026-11-11) — Accepted

- **Decision:** Corpus re-indexed to the committed files; full-size sources,
  optimized derivatives at embed time.
- **Context:** The design corpus needed stable, attributable sources.
- **Consequences:** `spec/design/` holds sources; `NOTICE` records attribution
  and public-domain basis.

### 8. Look assets stay local (2026-11-11) — Accepted

- **Decision:** Look assets are local and bundled with the client; there are no
  runtime art services or external requests.
- **Context:** The threshold and chrome should work as self-contained pages.
- **Consequences:** Assets are served as local same-origin files.

### 9. Wordmark reads `Cudgel VTT` (2026-11-11) — Accepted

- **Decision:** The wordmark reads `Cudgel VTT` (two words) on every surface.
- **Context:** The product name should be consistent.
- **Consequences:** Landing, join and board chrome use the same wordmark text.

### 10. Separate landing panels (2026-11-11) — Superseded

- **Decision:** Landing create and join are two separate panels, side-by-side
  when width permits, stacked otherwise.
- **Context:** Early threshold layout explored separate create/join panels.
- **Consequences:** Superseded by 39, which merged join and create into one
  entry panel.

### 11. Shared hero and wordmark on landing and join (2026-11-11) — Accepted

- **Decision:** Landing and join share the same hero art (the vanitas) and the
  same wordmark treatment.
- **Context:** The threshold should feel like one place.
- **Consequences:** Join uses the same hero at the same size and position; its
  wordmark is smaller and the chamber name is the `h1`.

### 12. No chamber name placeholder (2026-11-11) — Superseded

- **Decision:** Chamber name input has no placeholder (empty); a name generator
  is a v2 feature.
- **Context:** Placeholder text was ambiguous.
- **Consequences:** Superseded by 38: the landing create panel has no name field
  and generates `The {Adjective} {Place}` names.

### 13. Capitalized field and button labels (2026-11-11) — Amended

- **Decision:** Field and button labels are capitalized ("Chamber name",
  "Chamber ID", "Thy name", "Obol", "Create chamber", "Join", "Enter").
- **Context:** Labels needed a consistent register.
- **Consequences:** Amended by 55 (Chamber ID retired), 38 ("Open a New
  Chamber" in title case), 39 ("Enter the Chamber"), and later copy decisions.

### 14. "Thy name" (2026-11-11) — Accepted

- **Decision:** The member name field reads "Thy name" — archaic, evocative,
  fitting the threshold register.
- **Context:** Alternatives considered: "Moniker", "Alias", "Handle",
  "Nickname", "Your name".
- **Consequences:** The name prompt uses `Thy name` as its visible label and
  accessible name. Decision 56 moved it to the board's name prompt.

### 15. Mock variant A chosen (2026-11-12) — Accepted

- **Decision:** Mock variant A (mezzotint/vanitas register) is the direction;
  its mocks were the reference for the threshold and board chrome work.
- **Context:** Three mock variants were explored; A matched the threshold tone.
- **Consequences:** Variant A informed the implemented threshold and chrome.
  The mock artifacts were later retired by 36.

### 16. IM Fell English body face (2026-11-12) — Accepted

- **Decision:** Body face is IM Fell English, embedded.
- **Context:** The body face needed to sit with Pirata One and the print motif.
- **Consequences:** IM Fell English roman and italic are embedded as woff2 and
  used for body, forms and labels.

### 17. Initial landing/join column widths (2026-11-12) — Superseded

- **Decision:** The landing column widens to ~40rem for the side-by-side panels;
  the join page keeps a ~24rem column with a small wordmark above the chamber
  name heading.
- **Context:** Early layout for two side-by-side panels.
- **Consequences:** Superseded by 39, which set a shared ~26rem column.

### 18. Look and feel in v1 (2026-11-12) — Accepted

- **Decision:** Look and feel is in v1.
- **Context:** Visual identity was treated as release scope, not polish.
- **Consequences:** The threshold and board chrome visual identity shipped as
  part of the product.

### 19. Art corpus cut to one piece (2026-11-12) — Amended

- **Decision:** The art corpus is cut to the one piece in use, the vanitas
  hero; mocks B and C and the unused art were removed.
- **Context:** Unused art added weight and attribution surface.
- **Consequences:** Only the Collier vanitas remained in use initially. Amended
  by 53, which added twelve Batten river plates for threshold rivers.

### 20. Blood is fill-only; `--wound` for errors (2026-11-12) — Accepted

- **Decision:** `--blood` is a fill color only; error text uses a lighter
  `--wound` (≥4.5:1 on `--panel`).
- **Context:** Blood as text on `--panel` measured 2.45:1, below WCAG AA.
- **Consequences:** Errors use `--wound`; blood remains for primary fills and
  selected emphasis.

### 21. Wordmark VTT in IM Fell small caps (2026-11-12) — Accepted

- **Decision:** The wordmark sets "VTT" in IM Fell small caps beside a Pirata
  One "Cudgel", because Pirata One's V reads as U.
- **Context:** Pirata One rendered "Cudgel VTT" as "Cudgel UTT".
- **Consequences:** The wordmark uses mixed faces; chamber names keep
  blackletter flavour with the same V/U ambiguity accepted.

### 22. Wide hero band (2026-11-12) — Superseded

- **Decision:** The landing hero is a wide band (~2.5:1) so both panels sit
  above the fold at 1440×900; the panels align to the top instead of
  stretching.
- **Context:** Early hero layout aimed to keep forms above the fold.
- **Consequences:** Superseded by 32, which selected a 4:3 vanitas hero at
  24rem.

### 23. Obol reveal presence and copy button (2026-11-12) — Accepted

- **Decision:** The obol reveal gets the most presence on the page: obol in its
  own double-rule box, larger and letterspaced, warning in bone, and a Copy
  button.
- **Context:** The reveal is the product's signature moment.
- **Consequences:** The reveal uses `--flame` monospace, a double-rule box, bone
  warning text, and a `Copy` button.

### 24. Board active/disconnected blood use (2026-11-12) — Superseded

- **Decision:** On the board, solid blood marks only the active tool; the
  disconnected banner is void with a blood rule.
- **Context:** Blood needed a restrained meaning on the board.
- **Consequences:** Superseded by 49, which removed blood from board chrome
  except the disconnected banner rule and gave pressed states a quiet flame/bone
  treatment. The disconnected banner rule remains blood.

### 25. Board input figures and native controls (2026-11-12) — Accepted

- **Decision:** Board inputs and numbers use lining figures; IM Fell is for
  labels. Native controls are themed (`accent-color`, color swatch).
- **Context:** IM Fell's old-style figures made numeric values hard to read.
- **Consequences:** Monospace/lining figures are used for inputs and numbers;
  native controls follow the palette.

### 26. Tool icons (2026-11-12) — Superseded

- **Decision:** Tools get hairline inline-SVG icons; abbreviations are not
  built.
- **Context:** The tool rail needed compact affordances.
- **Consequences:** Superseded by 33: tool icons were dropped for now; tool
  names and key chips are used.

### 27. Canvas dark background settled (2026-11-12) — Superseded

- **Decision:** The canvas background and grid colors (`--void`, `--ash` at low
  alpha) were settled; the rest of canvas rendering stayed post-v1.
- **Context:** The chrome needed to avoid framing a white rectangle.
- **Consequences:** Superseded by 30, which kept the board canvas light
  (`--paper`) for legibility and member-chosen colors.

### 28. Obol monospace (2026-11-12) — Accepted

- **Decision:** Obols use an embedded monospace with character (Courier Prime
  or IBM Plex Mono, decided against screenshots).
- **Context:** The system mono looked out of place next to IM Fell.
- **Consequences:** Settled by 34 as Courier Prime.

### 29. Grain and hero treatment (2026-11-12) — Superseded

- **Decision:** Grain is committed to visibly (≈0.25) or dropped; the hero may
  get a light sepia/desaturate treatment. Both are judged in screenshots.
- **Context:** Texture needed to read in screenshots, not just in theory.
- **Consequences:** Superseded by 31: grain and vignette were dropped.

### 55. Joining takes obol alone (2026-11-12) — Accepted

- **Decision:** Joining takes the obol alone: the landing join
  panel and the join page each hold one field, "Obol". The "Chamber ID" label of
  decision 13 is retired, and the error "No chamber has that id." with it.
- **Context:** The obol is the credential; chamber id in the join form was
  redundant.
- **Consequences:** Join forms use `Obol` only. Formerly decision 15; renumbered
  to 55 to resolve the duplicate 15/16 ID collision.

### 56. "Thy name" moves to the board (2026-11-12) — Accepted

- **Decision:** "Thy name" (decision 14) moves to the board's name prompt; a
  member enters as a lost soul (`Lost soul #K7QM`) until they answer it.
- **Context:** The threshold should not ask for a name before entry.
- **Consequences:** The board name prompt owns the "Thy name" field. Formerly
  decision 16; renumbered to 56 to resolve the duplicate 15/16 ID collision.

### 30. Board canvas stays light (2026-11-13) — Accepted

- **Decision:** The board canvas stays light, a flat paper tone (`--paper`),
  with the grid in a dark token at low alpha.
- **Context:** A void canvas limited member-chosen colors and hurt legibility.
- **Consequences:** The canvas uses `--paper`; the chrome around it keeps the
  dark palette. Supersedes 27.

### 31. No grain and no vignette (2026-11-13) — Accepted

- **Decision:** No grain and no vignette. Threshold pages and board chrome sit
  on a flat background color, as in the reference mocks.
- **Context:** Grain was nearly invisible at mock opacity and added complexity.
- **Consequences:** The double-rule motif and hero remain; texture is flat.
  Settles 29 by dropping grain.

### 32. 4:3 hero at 24rem, top-aligned (2026-11-14) — Accepted

- **Decision:** The hero is a 4:3 vanitas at 24rem, centred, cropped to show
  the skull on the inverted crown, at the same size and position on landing,
  the obol reveal and join. The threshold layout is top-aligned rather than
  centred vertically, and the landing forms stay above the fold at 1440×900.
- **Context:** The wide band did not present the vanitas well.
- **Consequences:** Hero layout is consistent across threshold states.
  Supersedes 22.

### 33. No tool icons for now (2026-11-14) — Accepted

- **Decision:** No tool icons for now. The tool rail shows the tool names only.
- **Context:** Hairline icons did not read clearly at board size.
- **Consequences:** Tools are labelled by accessible names; icons may return
  later. Supersedes 26.

### 34. Obols use Courier Prime (2026-11-14) — Accepted

- **Decision:** Obols use Courier Prime.
- **Context:** Courier Prime fit the IM Fell/body palette better in screenshots.
- **Consequences:** `--obol-face` uses Courier Prime. Settles 28.

### 35. Board labels small (2026-11-14) — Amended

- **Decision:** Board labels are small: rooms, shapes and lines at 11, POIs at
  10 and close under their square; the size readout stays at 16. Labels
  annotate the map and should not compete with it.
- **Context:** Large labels dominated the board.
- **Consequences:** Label sizing follows the 4-pixel unit after 45 and gains
  markup rules in 51. Amended by 45, 51.

### 36. Mocks and screenshots retired (2026-11-14) — Accepted

- **Decision:** The mocks and screenshots are retired. The pages built in the
  visual-design work are now the reference, and variant A mocks were removed.
- **Context:** Maintaining mocks beside implemented pages created drift.
- **Consequences:** Mocks are not the reference. Supersedes 6.

### 37. Key chips (2026-11-14) — Amended

- **Decision:** Each tool button with a key, and undo and redo, carry a small
  muted `kbd` chip after the label: a hairline box in `--ash`, set in the obol
  face at 0.7rem. On the pressed tool the chip takes the pale bone text of the
  button. Chips are visual only; shortcuts remain available to assistive technology, and
  the accessible name stays the label.
- **Context:** Shortcuts should be visible without changing accessible names.
- **Consequences:** Tool bar buttons show key chips. Amended by 49, which
  widened the bone chip treatment to every pressed tool bar button.

### 38. Create panel simplified (2026-11-14) — Amended

- **Decision:** The create panel has no name field and no copy, only a larger
  "Open a New Chamber" button centred in the panel; its label is in title case,
  unlike the labels of decision 13. The landing page generates
  `The {Adjective} {Place}` names, superseding 12; the server's
  "Untitled chamber" default stays for API callers.
- **Context:** The threshold should not ask for chamber naming before entry.
- **Consequences:** Create is one button. Supersedes 12. Amended by 39, which
  merged it into one entry panel.

### 39. One entry panel (2026-11-14) — Accepted

- **Decision:** The landing page merges join and create into one panel in the
  ~26rem column: the obol input and "Enter the Chamber" on top, an "or"
  divider, then "Open a New Chamber". Both buttons are full width and the same
  size. The join page's obol form matches it. The obol input has no visible
  label: a placeholder "OBOL" for sight and accessible name "Obol", with the
  placeholder in `--ash` for contrast. In the narrower
  column, the revealed obol stays on one line at up to 1.3rem. The obol input is
  as tall as the buttons, and its text and placeholder are centred.
- **Context:** Two panels were heavier than the threshold needed.
- **Consequences:** Landing and join share the same entry panel shape.
  Supersedes 10 and 17; amends 38.

### 40. The bars wrap (2026-11-24) — Amended

- **Decision:** On a desktop window too narrow for one row, the header and the
  tool bar continue their controls on further rows instead of scrolling sideways
  out of sight, from 640 CSS px. Rows take a small row gap; the
  order is the natural one, except that reset zoom and help wrap together at the
  right, and so do rename, the roster count and the skull. The popover stays a
  fixed-width inspector at the top right, and it, the disconnected banner and
  the resyncing chip sit just below the bars' last row rather than at a fixed
  offset. At 800 px and wider the board looks exactly as before; this is checked
  by comparing screenshots with main.
- **Context:** Narrow desktop windows hid controls.
- **Consequences:** Bars wrap instead of scrolling. Amended by 46, which moved
  zoom/help and changed the wrapping exception; the rest of 40 stands.

### 41. The popover layer line (2026-11-28) — Accepted

- **Decision:** Under the title, inside the title's hairline rule, one line in
  the italic body face in `--ash` names the layer (`beneath` or `atop`, spec
  v0.93). It never carries digits: IM Fell's old-style "1" reads like "ı".
- **Context:** Members needed a quiet indication of drawing layer.
- **Consequences:** The popover shows a layer line with tooltip/title context.

### 42. Pay the Ferryman (2026-11-28) — Amended

- **Decision:** When the server gates creation, "Open a New Chamber" swaps the
  entry panel's
  content in place for a step titled "Pay the Ferryman": one italic explanation
  line in the chamber's voice, the danake field (placeholder "DANAKE",
  accessible name "Danake", styled like the obol input), "Open the Chamber" as the
  primary button, and a quiet "Back". The panel keeps its size and position
  through the swap, and Back or Escape restores the join-or-open choice. A
  refused danake reads "The ferryman does not take that coin." as an alert.
- **Context:** Gated creation needed to fit the threshold without changing its
  mood.
- **Consequences:** The danake step is an in-panel swap. Amends 3 (explanation
  line inside the entry panel). Amended by 43 (landing epigraph outside the
  panel) and 52 (free/danake mode parity and spacing rules). Reviewed through
  screenshots.

### 43. The landing epigraph (2026-11-28) — Accepted

- **Decision:** The landing page closes with one short italic line in the
  chamber's voice saying what the place is. It sits beneath the entry panel and
  above the version footer: a hairline rule broken by a dagger (†, hidden from
  assistive technology), then the line, centred in IM Fell italic, about 22rem
  wide with balanced wrapping. It is real text, not part of the wordmark
  heading's accessible name. It shows in the initial, error and Pay the Ferryman
  states and is hidden while the obol is revealed, so nothing competes with the
  one-time warning (23). Nothing above the panel moves for it. The panel stays
  above the fold where it did before; the epigraph and the version footer may
  fall below the fold on short or narrow viewports. The join page has no
  epigraph. "No master over the table" means no roles or permissions, not no GM.
- **Context:** The landing page needed a brief explanation of the place without
  breaking the threshold mood.
- **Consequences:** Landing has a prose epigraph outside the entry panel.
  Amends 3 and 42. Reviewed through screenshots.

### 44. Note legend chips (2026-11-29) — Accepted

- **Decision:** The legend at the foot of the note page shows each markup entry
  as a uniform chip: ink fill, bone text, a hairline border, set in the obol
  face at 0.78rem, no per-entry font, size or weight. The chips sit in one
  centered row at the default page width and wrap onto centered rows only on
  windows too narrow for it.
- **Context:** The note legend needed to be readable and consistent.
- **Consequences:** Note legend chips are uniform. Reviewed through screenshots,
  not scenarios.

### 45. Board labels follow the 4-pixel unit (2026-11-29) — Amended

- **Decision:** Since the grid was fixed at 10 world units and 4 CSS pixels per
  unit, room, line and image labels are drawn at 13 and POI labels at 12, which
  amends 35's 11 and 10. A frame's label is 1.2 times a room's, in the frame's
  own ink with the label halo and a small paper patch behind it, so the border
  never shows through, even between words; the border is always drawn whole.
- **Context:** Label sizes needed to align with the board's pixel grid.
- **Consequences:** Label sizes use the 4-pixel unit. Amends 35. Amended by 51,
  which added markup rules. Reviewed through screenshots.

### 46. Zoom in the corner, notices in one stack (2026-11-29) — Accepted

- **Decision:** The tool bar holds only the tools and snap to grid, and at 640
  px it wraps to two rows with nothing pinned to the right. Help joins the
  header's member controls, before rename. Zoom is a 44 px-wide vertical group
  over the canvas's lower-left corner: "+", the percentage readout in the obol
  face on ink, "−", then a smaller "reset". Every notice shares one
  right-aligned column at the lower right, kept clear of the zoom group's width;
  refusals keep their flame-on-ink look and playful notices theirs. The popover
  stays above the stack.
- **Context:** The board chrome needed clearer zoom and notice placement.
- **Consequences:** Zoom moved to bottom-left; notices stack bottom-right.
  Supersedes 40's clause that reset zoom and help wrap together at the right;
  the rest of 40 stands. Reviewed through screenshots.

### 47. The tool bar keeps ranks (2026-11-29) — Amended

- **Decision:** Every control of the tool bar, the eight tools and snap to
  grid, has one common width, so when the bar wraps the controls line up in
  columns and the last row stays ragged on the left. Inside a tool button the
  name sits at the left and its key at the right, so the keys form a column too.
  Snap to grid is a toggle button, no longer a checkbox, and loses the gap that
  set it apart; its pressed state is quiet, never the blood fill of the active
  tool nor the flame fill of the lit skull, so the bar shows one loud fill.
  Spacing is tightened so the whole bar still fits on one row at 800 px. The top
  bar is unchanged.
- **Context:** Wrapped tool bars needed visual alignment.
- **Consequences:** Tool bar controls share width and column alignment. Amended
  by 49 (quiet pressed look replaced the "one loud fill" premise) and 48 (snap
  label). Reviewed through screenshots, including 800 px.

### 48. The snap toggle says `snap` (2026-11-30) — Accepted

- **Decision:** Its visible label reads `snap`, so that with its `X` chip it
  fits the common width of decision 47; its accessible name stays `snap to
  grid`. It is laid out like a tool, name at the left and key at the right. The
  bar still fits on one row at 800 px.
- **Context:** The full "snap to grid" label did not fit the common tool width.
- **Consequences:** Visible label is `snap`; accessible name remains
  `snap to grid`. Reviewed through screenshots.

### 49. One quiet pressed look (2026-11-30) — Accepted

- **Decision:** Every pressed button on the board - the active tool, snap when
  on, the lit skull and the pressed weight and dash buttons of the popover -
  looks the same: a flame border and bone text, or a bone icon, over the
  button's usual ink, with no fill and no tint. The pressed tool bar buttons'
  key chips, snap's included, take a bone border and bone text. Hover stays a
  flame border with flame text, so pressed is told from hover by the text:
  clicking a button under the pointer turns its text from flame to bone, and in
  the tool bar its chip from ash to bone. A pressed button under the pointer
  keeps the pressed look exactly. The unlit skull's icon turns flame on hover
  like every other button.
- **Context:** The board chrome needed one consistent pressed treatment.
- **Consequences:** Flame marks affordance and pressed borders; blood no longer
  appears in the board chrome except as the disconnected banner's rule. Costs
  accepted: the active tool is less loud on a busy board, snap when on looks
  like the active tool, and a lit skull is a thin frame. Supersedes 24's solid
  blood on the active tool and the Tokens note that active-tool treatments get
  blood accents; widens 37's bone chip to every pressed tool bar button;
  supersedes 47's clause that the bar shows one loud fill. Layout, widths, the
  one-row fit at 800 px and the focus ring are unchanged. Reviewed through
  screenshots.

### 50. POI icons are quiet marks (2026-11-30) — Accepted

- **Decision:** A POI may carry one of six icons: circle, square, triangle,
  diamond, star and cross, the cross being an X. On a rect or polygon POI the
  icon is a filled silhouette in ink over the fill, centered as a room's label
  is. It spans 75% of the box's shorter side, but at most 16 world units (64 px
  at 100%), so a large POI keeps a modest mark; the cap is in world units, so
  the icon zooms with its box and labels. Only where the fill is too dark for
  the ink (contrast with ink under WCAG 3:1 for graphics) does the icon get a
  paper halo, three fifths of a POI label's halo at every icon size; fills with
  enough contrast get no halo. On a point POI the icon replaces the dot: about
  16 px at every zoom, filled with the POI's colour and outlined in ink as the
  dot is. Every icon is drawn inside one circle, 20 px across on a point, twice
  the dot's, which is also the point's outline for clicks and line ends; star
  and triangle reach that circle and circle, square and diamond sit inside it.
  In the popover, an icon picker sits right after the shape picker: `none`,
  then the six symbols, as buttons with the pressed look of 49.
- **Context:** POIs needed optional, quiet iconography that did not overpower
  labels or the map.
- **Consequences:** POI icons are available in the model and popover. Rejected
  after prototyping: a halo a quarter of the icon's size; a halo only as wide as
  a label's on every fill; a halo on every fill growing with the icon; two
  fifths of a label's halo on dark fills only; 60% of the box with no cap; a
  black point icon; and a 16 px circle around a point's icon. Reviewed through
  screenshots of iconed POIs at 100%, zoomed out and zoomed in, and of the
  popover's icon picker.

### 51. Labels use note markup in their own face (2026-11-30) — Accepted

- **Decision:** Room, frame, POI, line and image labels keep their sans-serif
  body type, proportional measuring and paper halo. Heading levels use the
  notes' 1.5 and 1.2 size proportions and the 1.25 line height; a rule occupies
  one body line and spans the block's widest line. Every line is centred as one
  block. A multi-line line label sits on a paper patch that hides the path
  beneath it; a single-line label keeps its bare halo. A frame's later lines
  hang inside over its paper patch. Unmarked, tab-free single-line labels keep
  their previous pixels. The label editor grows with its source and shows no
  markup legend for now.
- **Context:** Board labels needed richer formatting without losing their map
  role.
- **Consequences:** Labels support note markup with board-specific rendering
  rules. Rule weight, halos, patches, the editor and the plain-label comparison
  are reviewed through screenshots. Amends 35
  and 45.

### 52. One threshold in either creation mode (2026-12-01) — Accepted

- **Decision:** Before creation begins, the landing page's entry panel and
  everything below it have the same size and position in free and danake modes
  at every viewport width; the inactive payment step contributes nothing to
  layout. The panel keeps its size and position through the choice/payment swap
  at desktop, at the reported 1280 by 900 window and at the standard narrow
  width, 390 px. It uses comfortable, content-driven spacing, with the payment
  step's internal spacing tightened so its content fits without clipping, and
  never a fixed panel height. At extreme widths where wrapped payment content
  cannot fit comfortably, 320 px being the example used in review, it may grow
  to fit. A refused-danake alert may likewise grow the panel; decision 42's
  stability guarantee covers the swap, not alert appearance. The existing focus,
  creation, refusal, Back and Escape behavior is unchanged.
- **Context:** The Pay the Ferryman step made the landing panel shift between
  free and danake modes.
- **Consequences:** Free and danake thresholds are visually aligned before
  creation begins. Amends 42. Reviewed through screenshots at desktop, 1280 by
  900 and 390 px.

### 53. Batten art rivers (2026-12-01) — Amended

- **Decision:** Landing and chamber login gain two slow decorative rivers on
  wide screens, using the twelve distinct Batten plates and the left/right order
  in the art corpus. The spec-writer curated these twelve fantasy, mystery and
  danger works, and the user approved this specific selection; final crop,
  prominence and motion review remains a separate kill gate. The same sets serve
  both pages. The left descends and the right ascends; reduced motion and
  narrower windows hide both entirely. Outer margins, fixed positioning and the
  untouched central column and Collier hero follow the prototype, but its
  unattributed placeholders do not ship. Final sources, explicit reproducible
  derivation and independent per-work `NOTICE` records are required.
- **Context:** The threshold needed decorative side art without competing with
  the central forms.
- **Consequences:** The art corpus expanded beyond the single vanitas hero for
  the threshold. Expands 19's one-piece corpus for the threshold and leaves 31's
  no-vignette rule and 32's central geometry intact. Amended by 54.

### 54. Keyhole crops, narrower rivers and warm tapestry framing (2026-12-01) — Accepted

- **Decision:** The user's first visual review asked for a 20% narrower
  horizontal field of view, so each plate hints at the rest of its work like a
  glimpse through a keyhole. Every source crop keeps its previous height, y
  offset and centre, but only 80% of its width; the derivative is therefore
  720×1200 at a 3:5 ratio. The river width also reduces to 80% of its previous
  value, using `clamp(9.6rem, 16vw, 17.6rem)`. Outer gutters, the central
  column, order and animation are unchanged. The plates are warm, subdued and
  slightly sepia-toned to sit with the Collier hero rather than compete with it,
  and each river carries a vertical double-frame tapestry edge with no top or
  bottom decoration.
- **Context:** Initial river crops showed too much and competed with the
  threshold.
- **Consequences:** River plates are narrower, warmer and framed as tapestry
  edges. Amends 53.
