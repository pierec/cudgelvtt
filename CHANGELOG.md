# Changelog

All notable changes to cudgelvtt are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- A GIF no longer races through its frames to catch up for the time your window was away.

## [1.10.0] - 2026-12-15

### Added

- An image that takes its time to read shows a small marker you can move, label or delete while it arrives.
- A picture still uploading can be labelled, sent to the back or called off with Delete, and undo politely waits until it lands.
- Tell the chamber what a square or a hex step is worth, five feet or six miles, and sizes speak in it; until then they count squares.
- A frame can keep its own scale, metres in the crypt and miles in the wilds, shown in a small legend in its corner.
- The ruler reads in the scale where you start it, and on a hex it counts hex steps.
- Drag out a hex as big as you like, or type its size once it is down, just as you would size a room.

### Changed

- A file the board cannot take now says so instead of vanishing.
- Chambers left behind by older releases are brought up to date on the way in, before the doors open; a chamber from a newer release is left untouched and turned away at the door.

### Fixed

- A GIF you look away from picks up its frame where it left off, instead of holding it too long.
- A line aimed at an image still on its way now says so, instead of vanishing.
- A picture that arrives while the connection is down no longer haunts the board as an empty placeholder.
- A dropped or pasted image lands on the board at once, and a slow file no longer snatches the selection back.
- A half-typed size or label now stays with what you typed it for when you grab another tool.
- A picture still uploading stays put when you trim a corner off the room it sits in, and stays put while the connection is down.
- Esc on the open list of who's here just closes it, sparing your half-drawn room, ruler and selection, and Esc in a field or the help leaves it open.
- A picture still uploading now behaves like any other: it stays put when anyone reshapes its room, leaves with the room that is deleted, and snaps back when the server turns down your move.
- When the disk refuses a few moves, the chamber writes its whole board down once it can, so a restart brings back the board as you left it.
- You are no longer signed out early while your seat is still remembered.

## [1.9.0] - 2026-12-10

### Added

- Measure straight across the board without leaving a mark.

### Changed

- Let go of your selection with Esc or a plain click away, without putting down the Pan tool.

## [1.8.0] - 2026-12-08

### Added

- Stamp flat-top or pointy-top hexes that line up on the guide and carry their contents with them.
- Animated pictures now play on the board.
- A wrong turn or a chamber that will not open now shows a proper threshold page with a way back, instead of a cryptic scrap of text.
- Operators can choose how much of each chamber's recent past is remembered for undoing.

### Changed

- Notes in Cyrillic, Japanese, Arabic or emoji now travel and rest at their true size, no longer puffed up to two or three times their weight.
- A chamber's memory of past changes is now kept by weight, not by count, so no busy table can fill the server's disk: `op_log_retain_bytes` (64 MiB unless you say otherwise) replaces `op_log_retain`, which the server now shrugs off with a warning.
- Text pasted from slides and PDFs keeps its line breaks, and stray control characters are swept out of notes, labels and names.
- The server now only takes JSON that says it is JSON: scripts that post with `curl -d` need `curl --json` instead.
- Behind a proxy that rewrites the server's address (nginx does by default), a board on plain http now needs the proxy to pass that address through, or `public_base_url` set, or its writes are turned away.

### Fixed

- Visitors who mumble a request one byte at a time, or sip a reply just as slowly, are now shown the door instead of jamming it for everyone.
- A board can no longer be stuffed with so much writing that the whole server runs out of breath; once full, it politely refuses to grow.
- Sweeping a great heap of things off the board at once no longer freezes it while they go.
- Deleting something with a tangle of lines attached no longer knocks everyone off the board; a change too big to share is turned away instead.
- Undoing a big delete brings everything back, however much it was.
- A wobbly connection no longer wipes out what you can undo.
- A new thing or a beckon aimed at one now needs a proper id, so a mangled or oversized id is turned away instead of being stored.
- A flood of new things no longer makes a crowded table hold its breath, and nothing can be shoved so far to the front that the next new thing wraps around to the very bottom.
- Pictures of absurd size are now turned away at the door, before they can bog down everyone's board.
- A page on a neighbouring site can no longer scribble on a board in the name of a member who wanders by.

## [1.7.0] - 2026-12-03

### Changed

- The revealed obol now leads to the chamber door without leaving the page, and the way back and forward remembers where it was shown.

## [1.6.1] - 2026-12-02

### Fixed

- The landing page's welcome no longer jumps before settling in.

## [1.6.0] - 2026-12-01

### Added

- Twelve old fairy-tale pictures drift along the threshold on wide screens, and bow out when you prefer stillness.

## [1.5.0] - 2026-12-01

### Added

- POIs can now be circles or ellipses, with independent width and height.

## [1.4.0] - 2026-12-01

### Added

- POIs can wear a mark — circle, square, triangle, diamond, star or cross — so the trap and the treasure tell themselves apart at a glance.
- Labels can now span several lines and use note-style headings, bold words and rules.

### Fixed

- The landing page no longer grows taller just because the ferryman guards new chambers.

## [1.3.2] - 2026-11-30

### Changed

- A pressed button now wears a thin flame frame instead of a fill, and the skull glows under your pointer like its neighbours.

## [1.3.1] - 2026-11-30

### Fixed

- The snap toggle now just says "snap", so it stays inside its button instead of spilling past it.

## [1.3.0] - 2026-11-30

The tools fall into line, the corners tidy themselves, and the chamber says plainly what it keeps.

### Added

- The landing page and a chamber's login form now fold out a short, plain promise of what this server keeps about you, and what it never writes down.

### Changed

- The tool bar lines up in tidy ranks when it wraps, and snap to grid is a button like the rest.
- The tools line up with their keys, and X flips snap to grid.
- Help climbs up beside your name, zoom huddles in the lower-left corner with a percentage to read, and every notice queues in one corner, oldest on top.

## [1.2.0] - 2026-11-29

The map grows wings: frames gather whole quarters under one banner, and nothing inside a room wanders off when its walls move.

### Added

- Frames gather rooms and all they hold under one labelled border, so a whole wing of the map moves as one.

### Fixed

- Stretching a room from its top or left edge, or dragging a corner of a drawn room, no longer shoves everything inside it across the map.

## [1.1.0] - 2026-11-28

The ferryman learns to charge for new doors, and the notes learn to stand up straight.

### Added

- The note page keeps a little legend at its foot, so nobody has to remember how to make a heading, bold words or a rule.
- The front door now says, quietly, what lies beyond it.
- Wrap a note line in -> and <- to sit it in the middle, and use ## for a smaller heading than #.
- The landing page and a chamber's login form now point to where cudgelvtt lives, tucked beneath the version.
- An operator can point that link somewhere else, or hide it altogether.
- The popover now says whether a thing lies beneath, like rooms, or atop, like everything else.
- The operator can set a danake, and then only those who pay the ferryman open new chambers; joining still takes just the obol.
- Every server setting is now written down, with an example config that lists them all and their defaults.

### Changed

- A note line starting with ### now shows its hashes as written.

### Fixed

- A chamber's login form keeps its version at the same height as the front door's.

## [1.0.0] - 2026-11-28

The doors creak open. One small binary, one shared board, and nothing standing between your table and the dungeon.

### Added

- Open a new chamber and get its obol, the coin for the ferryman: shown once, so copy it and keep it close.
- Anyone holding the obol walks right in. No accounts, no roles, no sign-up scroll to sign in blood.
- Lay out rooms as rectangles, ellipses or hand-drawn polygons; whatever you place inside a room moves with it.
- Mark points of interest, from a single pin to a polygon, and label everything.
- Pin parchment notes to the board, with headings and **bold**, and open any note on a page of its own.
- Draw lines between things: hair, fine or bold, solid, dashed or dotted, doubled like a road or crossed like a rail, bent where you like, and still attached when the rooms move.
- Drop an image file on the board, or paste one, for maps, handouts and portraits of the villain.
- Everyone sees every change as it lands, and the board is still there after a restart.
- A shaky connection loses nothing: unanswered work is sent again, shown faded until the server confirms it, and the board waits for you while the link is down.
- Undo and redo your own work, copy, paste and duplicate, snap to the grid, and find every shortcut under help.
- Zoom from the tool bar, and work every tool with a single finger on a touch screen.
- Arrive as a lost soul, take a name on the board, change it whenever you like, and see who else is lurking in the roster.
- The board announces, with some flair, when companions arrive, leave or take a new name.
- Beckon your companions: point at anything and their boards light it up, one click away.
- Light the shared skull, if you dare. Everyone will know, and everyone will hear it.
- For the keeper of the server: one self-contained binary with embedded storage, a plain config file, a quiet log, and optional Prometheus metrics.
- The landing page, a chamber's door and the help name the version that is running, and so does `cudgelvtt --version`.

[unreleased]: https://github.com/pierec/cudgel-vtt/compare/v1.10.0...HEAD
[1.10.0]: https://github.com/pierec/cudgel-vtt/releases/tag/v1.10.0
[1.9.0]: https://github.com/pierec/cudgel-vtt/releases/tag/v1.9.0
[1.8.0]: https://github.com/pierec/cudgel-vtt/releases/tag/v1.8.0
[1.7.0]: https://github.com/pierec/cudgel-vtt/releases/tag/v1.7.0
[1.6.1]: https://github.com/pierec/cudgel-vtt/releases/tag/v1.6.1
[1.6.0]: https://github.com/pierec/cudgel-vtt/releases/tag/v1.6.0
[1.5.0]: https://github.com/pierec/cudgel-vtt/releases/tag/v1.5.0
[1.4.0]: https://github.com/pierec/cudgel-vtt/releases/tag/v1.4.0
[1.3.2]: https://github.com/pierec/cudgel-vtt/releases/tag/v1.3.2
[1.3.1]: https://github.com/pierec/cudgel-vtt/releases/tag/v1.3.1
[1.3.0]: https://github.com/pierec/cudgel-vtt/releases/tag/v1.3.0
[1.2.0]: https://github.com/pierec/cudgel-vtt/releases/tag/v1.2.0
[1.1.0]: https://github.com/pierec/cudgel-vtt/releases/tag/v1.1.0
[1.0.0]: https://github.com/pierec/cudgel-vtt/releases/tag/v1.0.0
