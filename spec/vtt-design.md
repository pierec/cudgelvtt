# cudgelvtt — Look & feel

Status: **draft**; direction decisions taken (2025-11-11). No code has changed
for this yet.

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

The reference corpus lives in `spec/design/` (see *Art corpus* below). The
taste cluster it implies: vanitas still lifes, mezzotint blacks with small
luminous figures, Beardsley/Clarke decadent ink line, dark Italianate ruins.
Adjacent references for later hunting: Holbein's *Dance of Death* woodcuts,
emblem books (Alciato), Mörk Borg's punk energy, Cairn's restraint, TSR-era
module interiors.

## How we iterate (workflow)

- **I can see images.** The loop is: build, run the server, screenshot with
  Playwright (already a test dependency — a small `tools/shots.py` helper when
  the milestone starts), then I read the PNG and critique my own work. The
  user opens the same files to check.
- **Concrete references beat adjectives.** Screenshots, mockups, or art go in
  `spec/design/` and I can look at them.
- **Prototype in place.** The threshold pages are plain HTML+CSS, so we
  iterate on the real files and screenshot — no mockup tools.
- Desktop-first (a VTT is a desktop tool), but spot-check a narrow width so
  nothing breaks.

## Surfaces

| Surface | File | Current state |
|---|---|---|
| Landing (`GET /`) | `src/web/pages/landing.html` | bare forms: create, join, obol reveal |
| Join (`GET /c/{id}`) | `src/web/pages/join.html` | bare form: name, obol |
| Board shell | `src/web/pages/board_shell.html` | minimal inline `<style>`; **M3 churns this file in parallel** |

All pages are `#load`ed into the binary. `/static/` currently serves only
JavaScript with a hardcoded content type; serving a stylesheet means a small
`static_asset` extension (a content-type switch). Reversible, no ADR needed.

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
| `--blood` | `#a62b1f` | **primary actions and emphasis** (see below), errors |

Blood is present, not just an alarm color: primary buttons are blood with bone
text; the wordmark and active-tool treatments get blood accents. Errors also
use blood — they appear in place where the user just acted, so context
disambiguates; layout and wording do the work, not a second red.

Type:

- Display: **Pirata One** (OFL, blackletter) for the `cudgelvtt` wordmark,
  threshold headings, and the chamber name in the board header. Embed woff2
  via `#load`; fallback `Georgia, serif`.
- Body/forms: a readable old-style serif at comfortable sizes — candidate IM
  Fell (OFL) embedded alongside, or `Georgia, 'Iowan Old Style', serif` system
  stack; decide against screenshots.
- Obols, ids, codes: monospace, in `--flame`.
- Board chrome controls favor **readability over style**: legible face,
  generous contrast, no texture inside inputs.

Texture and motif:

- Subtle grain via an inline SVG `feTurbulence` data-URI (a few hundred bytes,
  no asset file), plus a soft `--void` vignette on threshold pages.
- The unifying motif is the **double-rule print border** from the Beardsley
  and Clarke plates: a hairline outer rule with a heavier inner rule, in
  `--ash` at low opacity. Panels, art mats, and dividers all use it — one
  motif everywhere, like module boxes.

## Phase A — threshold pages (centered design)

No overlap with M3; can start any time once this doc is accepted.

- Full-viewport layout, content centered as a single column (~24 rem max),
  optically slightly above true center.
- Wordless, for mystery: the Pirata One `cudgelvtt` wordmark alone at the top
  — no tagline, no explanatory copy, no "or" between the forms. A double-rule
  hairline divider separates create from join; the button labels carry the
  meaning.
- The column sits on a double-rule panel over the textured, vignetted
  background. **Layout reserves a hero-art slot above the wordmark** (empty in
  phase A, filled in phase C) so decoration doesn't force a redesign.
- The obol reveal ([UI-10b]) takes over the panel after creation: chamber
  link, obol in monospace `--flame`, the one-time warning.
- Join page: chamber name as the display heading, then the enter form.
- Errors ([UI-11]) appear in place under the offending form, in `--blood`.

## Phase B — board chrome (after M3 lands)

The board is a work surface: **readability first**. Canvas rendering (rooms,
corridors, grid, colors) is untouched — a separate conversation, post-v1.

The surrounding chrome gets the threshold's palette and grain: dark textured
header and tool rail, chamber name in Pirata One, active tool marked by a
blood treatment instead of bare bold, popover as a small double-rule panel.
Controls themselves stay crisp and high-contrast. **No DOM restructuring** —
class hooks and stylesheet only — so this never fights the canvas client work.

## Phase C — decoration

### Art corpus

The user-provided corpus in `spec/design/` is the source; all pieces are
public domain or PD-by-date (life+70). Attributions get confirmed and recorded
with source URLs in a root-level `NOTICE` during implementation.

| File | Piece | Confidence |
|---|---|---|
| `soap-bubble-16.webp` | Pieter Schenk, *Vanitas* mezzotint ("Mors ultima linea rerum est") | high — captioned in plate |
| `beardsley-illustration-00007.webp` | Aubrey Beardsley ink plate (d. 1898) | high — filename |
| `flowers.png` | Harry Clarke, white-line plate with "SILENCE" monument (d. 1931) | high — style |
| `48008593126_8c821a584a_b.webp` | Paradise Lost mezzotint, Eve and the serpent, attrib. John Martin (d. 1854) | medium |
| `943632il.jpg` | Symbolist etching, despairing figure | low — TBD |
| `Doodskop_Lucie_van_Dam_van_Isselt_2.jpg` | Skull and lantern, Lucie van Dam van Isselt (d. 1949; PD since 2020) | high — filename |
| `525217ld.jpg` | Italianate landscape with tower-tomb, river and boat | low — TBD |
| `603383sl.jpg` | Dutch vanitas: skull, candle, coins, tulips | low — TBD |
| `606163sl.jpg` | Dutch vanitas: skull, book, roemer, roses | low — TBD |

### Placement sketch

- **Landing hero:** the Schenk *Vanitas* — the Latin caption is itself
  wordless mystery. Alternative: the Martin mezzotint as a wide banner.
- **Obol reveal backdrop:** the tower-tomb landscape — river, boat, crossing.
- **Join page:** the Doodskop and lantern — you carry light into the chamber.
- **Error pages** (not found, chamber full): the despair etching.
- **Borders and dividers:** derived from the Beardsley/Clarke rule work;
  crops of the Clarke garden as occasional ornaments.
- **Favicon:** skull crop from a vanitas.
- Remaining vanitas pieces: rotation candidates; the corpus allows swapping
  art without redesign.

Art is seasoning, not the meal: pages must read fine with images disabled.
Optimize and embed small WebP via `#load`.

## Testing stance

Visual design is not behavior; the executable spec stays as-is. No new
scenarios for aesthetics ([UI-10b], [UI-11] already cover the behavioral
parts). Milestone gate is a **human screenshot review** of the three surfaces
plus the full BDD suite green. If a prettification change ever alters
behavior, that behavior gets a scenario first.

## Milestone framing (proposed, for `spec/vtt-plan.md` when accepted)

```
### M5 - Look & feel
Threshold pages, board chrome, decoration. Token-driven, CSS-mostly; no
canvas-rendering changes.
- **Selector:** full suite (no new scenarios; design is verified by review)
- **Gate:** human screenshot review of landing, join, and board.
```

Phase A may proceed ahead of M4/M3 since it touches disjoint files; B waits
for M3.

## Decisions taken (2025-11-11)

1. Display face: **Pirata One** (blackletter), embedded.
2. Blood is **present**: primary actions and emphasis, not errors only.
3. Threshold pages stay **wordless** — no tagline, more mystery.
4. The board values **readability over style**; the surrounding chrome may be
   stylish. Canvas rendering untouched pre-v1.
