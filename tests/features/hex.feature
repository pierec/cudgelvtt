@hex
Feature: Hexes
  Members stamp regular hex containers against a visible guide.

  Rule: Server handling of hexes

    Background:
      Given a chamber with Alice and Bob connected

    @OBJ-6 @OBJ-19 @OBJ-19b @SYNC-3 @http
    Scenario Outline: A hex add reaches another member
      When Alice adds a <orientation> hex "Tile" at (101.125, 102.25) with size 40
      Then the op is applied
      And Bob receives "Tile" as added

      Examples:
        | orientation |
        | flat        |
        | pointy      |

    @OBJ-19 @OBJ-2b @PER-3 @http
    Scenario: A hex survives a server restart
      Given a frame "Keep" at (20, 20) sized 200 by 150
      And a pointy hex "Tile" at (70, 80) with size 40 inside "Keep" with label offset (2.125, -3.25)
      And a note "Scrap" at (5, 6) inside "Tile"
      When the server restarts
      And Bob reconnects
      Then Bob's snapshot preserves "Tile" as last edited
      And Bob's snapshot has "Scrap" at (5, 6) inside "Tile"

    @OBJ-19 @OPS-10j @OPS-10n @OPS-10o @http
    Scenario Outline: A malformed hex is refused
      When Alice sends a hex <change> for "Tile"
      Then the op is rejected with status <status> and code "<code>"
      When Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has <count> objects
      And Carol's snapshot shows no change from the refused hex op

      Examples:
        | change                      | status | code                 | count |
        | add with a non-regular box  | 422    | invalid_size         | 0     |
        | add with nonzero rotation   | 422    | rotation_not_allowed | 0     |
        | add without an orientation  | 400    | invalid_payload      | 0     |
        | add with unknown orientation | 400    | invalid_payload      | 0     |
        | update to a non-regular box | 422    | invalid_size         | 1     |

    @ROOM-1 @ROOM-1b @FRAME-1 @OPS-14 @http
    Scenario: A frame can parent a hex
      Given a frame "Keep" at (20, 20) sized 200 by 150
      When Alice adds a flat hex "Tile" at (70, 80) with size 40 inside "Keep"
      Then the op is applied
      And Bob receives "Tile" as added
      When Alice adds a note "Scrap" at (5, 6) with parent "Tile"
      Then the op is applied
      And Bob receives "Scrap" as added

    @ROOM-1b @OPS-15 @http
    Scenario Outline: Rooms and hexes cannot parent peer containers
      Given a <outer> "Outer" at (55, 60) with size 80 for a parent test
      When Alice <action> a <inner> "Inner" under "Outer" for a parent test
      Then the op is rejected with status 422 and code "invalid_parent"

      Examples:
        | outer | inner | action    |
        | room  | hex   | adds      |
        | hex   | room  | adds      |
        | hex   | hex   | adds      |
        | room  | hex   | reparents |

    @ROOM-6c @ROOM-6d @SYNC-3 @LINE-4 @http
    Scenario: A hex delete lists its removed children
      Given a flat hex "Tile" at (100, 100) with size 40
      And a rect room "Hall" at (105, 105) sized 25 by 25
      And a note "Scrap" at (10, 10) sized 10 by 10 inside "Tile"
      And a POI "Altar" at (20, 20) sized 5 by 5 inside "Tile"
      And a line "Rope" from (0, 0) to "Scrap"
      When Alice deletes "Tile"
      Then Bob's delete event for "Tile" lists only "Scrap" and "Altar" as deleted children
      And Bob's delete event for "Tile" has an effect on "Rope" whose last end is Free at dx 115 and dy 115
      When Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Hall" at (105, 105)

    @FRAME-7 @FRAME-7b @http
    Scenario: A frame delete releases its hex
      Given a frame "Keep" at (100, 100) sized 200 by 150
      And a flat hex "Tile" at (20, 30) with size 40 inside "Keep"
      And a note "Scrap" at (5, 6) inside "Tile"
      When Alice deletes "Keep"
      Then Bob's delete event for "Keep" has an effect releasing "Tile" to the world at (120, 130)
      When Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Tile" at (120, 130) with no parent
      And Carol's snapshot has "Scrap" at (5, 6) inside "Tile"

    @OPS-16g @UNDO-7d @UNDO-7c @http
    Scenario: Undoing a hex delete restores its contents
      Given a pointy hex "Tile" at (100, 100) with size 40 with label offset (2, 3)
      And a note "Scrap" at (5, 6) with z 8 inside "Tile"
      And a line "Rope" from (0, 0) to "Scrap"
      And Alice deleted "Tile"
      When Alice reverts her delete of "Tile"
      Then the op is applied
      When Carol joins the chamber
      And Carol connects
      Then Carol's snapshot preserves "Tile" as last edited
      And Carol's snapshot preserves "Scrap" as last edited
      And Carol's snapshot has "Rope" with its last end attached to "Scrap"

  Rule: Stamps, moves and selection

    Background:
      Given a board open for Alice in a new chamber

    @UI-1d @UI-33 @UI-61 @HEX-2 @ui
    Scenario: The hex shortcut opens its tool options
      When Alice presses the 4 key
      Then the hex tool is active
      And the popover is titled "placing hex"
      And Alice's hex options show "flat-top" at size "4" with fill "#d9d2c3"
      And Alice sent no op during the gesture

    @HEX-1 @HEX-3 @HEX-6 @HEX-7 @ui
    Scenario Outline: A stamp matches a neighboring hex edge
      Given Alice selected the hex tool
      And Alice set the hex tool to <orientation>
      When Alice stamps "First" at <click one>
      And Alice stamps "Next" at <click two>
      Then Alice's render list has the center of "First" at <center one>
      And Alice's render list has the center of "Next" at <center two>
      And Alice's "First" and "Next" share exactly one full hex edge

      Examples:
        | orientation | click one | click two | center one    | center two    |
        | flat-top    | (53, 33)  | (83, 50)  | (50, 34.6410) | (80, 51.9615) |
        | pointy-top  | (33, 53)  | (50, 83)  | (34.6410, 50) | (51.9615, 80) |

    @HEX-5 @HEX-7 @UI-13c @ui
    Scenario: A stamp with snap off keeps its clicked center
      Given Alice turned snapping off
      When Alice stamps "Tile" at (87, 76)
      Then Alice's render list has the center of "Tile" at (87, 76)
      And Alice sees the flat hex guide of size 40

    @HEX-3 @UI-24j @UI-24k @ui
    Scenario: Shift keeps the hex tool ready to stamp
      When Alice stamps "Tile" at (87, 76) holding Shift
      Then the selection is "Tile"
      And the hex tool is active

    @HEX-3 @UI-24h @ui
    Scenario: A hex-tool click on a hex selects it
      Given a flat hex "Tile" at (100, 100) with size 40
      When Alice clicks (120, 115) with the hex tool
      Then the selection is "Tile"
      And the select tool is active
      And Alice sent no op during the gesture

    @HEX-3 @HEX-4 @ROOM-3e @ui
    Scenario: A stamp over a room leaves its contents alone
      Given a rect room "Hall" at (70, 80) sized 100 by 70
      And a POI "Altar" at (52, 27) sized 4 by 4 inside "Hall"
      And a POI "Loose" at (109, 101) sized 4 by 4
      When Alice stamps "Tile" at (111, 103)
      Then "Tile" has no parent in Alice's model
      And "Altar" is a child of "Hall" in Alice's model
      And "Loose" has no parent in Alice's model

    @HEX-1 @UI-7c @ui
    Scenario: A click on an empty hex box corner misses
      Given a flat hex "Tile" at (100, 100) with size 40
      And Alice selected "Tile"
      When Alice clicks (103, 102) with the select tool
      Then nothing is selected

    @HEX-1 @LINE-2 @UI-17e @ui
    Scenario: A line ends at the hex outline
      Given a flat hex "Tile" at (100, 100) with size 40
      And a line "Rope" from (150, 100) to "Tile"
      Then Alice's drawn path of "Rope" ends at (135, 108.6603)

    @HEX-5b @UI-13c @ui
    Scenario: A mixed selection shows its first hex guide
      Given a flat hex "First" at (80, 100) with size 40
      And a pointy hex "Next" at (150, 100) with size 60
      And a note "Scrap" at (250, 150)
      And Alice selected "Scrap, First, Next"
      Then Alice sees the flat hex guide of size 40
      When Alice shift-clicks "First" with the select tool
      Then Alice sees the pointy hex guide of size 60

    @HEX-5 @UI-13c @ui
    Scenario Outline: The placing tool supplies the guide over a selection
      Given a pointy hex "Tile" at (100, 100) with size 60
      And Alice selected "Tile"
      When Alice selects the <tool> tool
      Then Alice sees the <guide>

      Examples:
        | tool | guide                     |
        | hex  | flat hex guide of size 40  |
        | POI  | square guide of period 10 |

    @HEX-5 @HEX-7 @UI-37c @UI-13c @ui
    Scenario Outline: A mixed drag follows the grabbed object's snap
      Given a flat hex "Tile" at (60, 34.6410161514) with size 40
      And a POI "Altar" at (150, 100) sized 4 by 4
      And Alice selected "Tile, Altar"
      When Alice holds "<lead>" at a drag offset of (26, 18) without releasing
      Then Alice sees the <guide>
      When Alice releases the mouse
      Then Alice's render list has the center of "Tile" at <hex center>
      And Alice's render list has the center of "Altar" at <poi center>

      Examples:
        | lead  | guide                     | hex center     | poi center     |
        | Tile  | flat hex guide of size 40  | (110, 69.2820) | (182, 119.3205) |
        | Altar | square guide of period 10 | (108, 69.9615) | (180, 120)      |

    @HEX-8 @HEX-5b @UI-25b @UI-13c @ui
    Scenario: A hex resize takes its size without snapping
      Given a flat hex "Tile" at (100, 100) with size 40
      And Alice selected "Tile"
      When Alice holds the top-left handle of "Tile" at (91, 95) without releasing
      Then Alice's size readout shows "4.9 × 4.24 sq"
      And Alice sees the flat hex guide of size 40
      When Alice releases the mouse
      Then Alice sees the flat hex guide of size 49
      And Alice's drawn box for "Tile" runs from (91, 92.2058) to (140, 134.6410)

    @HEX-8 @ROOM-7b @UNDO-3 @ui
    Scenario: A hex resize leaves its child in place
      Given a flat hex "Tile" at (100, 100) with size 40
      And a note "Scrap" at (2, 2) sized 10 by 10 inside "Tile"
      And Alice selected "Tile"
      When Alice holds the top-left handle of "Tile" at (113, 109) without releasing
      And Alice releases the mouse
      Then Alice's last op sent is a batch of 2 updates
      And "Scrap" is a child of "Tile" in Alice's model
      And Alice's render list has the center of "Scrap" at (107, 107)

    @HEX-4 @ROOM-3 @SYNC-7b @ui
    Scenario: A peer reparent survives a note resize
      Given a flat hex "Tile" at (100, 100) with size 40
      And a note "Scrap" at (5, 5) sized 20 by 20 inside "Tile"
      And a board open for Bob in the same chamber
      And Alice selected "Scrap"
      And Alice turned snapping off
      When Alice holds the top-left handle of "Scrap" at (102, 102) without releasing
      And Bob reparents "Scrap" to the world at the same world anchor through their board
      Then Alice has received the world reparent of "Scrap"
      When Alice releases the mouse
      Then "Scrap" has no parent in Alice's model
      And "Scrap" has size 23 by 23 in Alice's model
      And Alice's render list has the first corner of "Scrap" at (102, 102)

  Rule: Drawing and sizing

    Background:
      Given a board open for Alice in a new chamber

    @HEX-11 @UI-33c @ui
    Scenario Outline: A drag with the hex tool draws a hex
      Given Alice selected the hex tool
      And Alice set the hex tool to <tool orientation>
      When Alice drags a box with the hex tool from (100, 100) to <end>
      Then Alice sent exactly 1 op during the gesture
      And Alice's model contains a <orientation> hex at (100, 100) with size 50

      Examples:
        | tool orientation | end        | orientation |
        | flat-top         | (150, 120) | flat        |
        | pointy-top       | (120, 150) | pointy      |

    @HEX-11 @ui
    Scenario Outline: A drag draws a hex toward the pointer
      When Alice drags a box with the hex tool from <start> to <end>
      Then Alice's model contains a flat hex at <corner> with size 50

      Examples:
        | start      | end        | corner          |
        | (150, 150) | (100, 130) | (100, 106.6987) |
        | (150, 100) | (100, 120) | (100, 100)      |
        | (100, 150) | (150, 130) | (100, 106.6987) |

    @HEX-11 @UI-24g @ui
    Scenario: A drag back to its press adds nothing
      When Alice drags with the hex tool from (100, 100) through (50, 20) and back to (0, 0) screen pixels
      Then Alice sent no op during the gesture
      And the hex tool is active

    @HEX-4 @HEX-11 @ui
    Scenario: A drawn hex leaves the objects under it alone
      Given a POI "Loose" at (109, 101) sized 4 by 4
      When Alice drags a box with the hex tool from (100, 100) to (150, 120)
      Then Alice's model contains a flat hex at (100, 100) with size 50
      And "Loose" has no parent in Alice's model

    @HEX-11 @HEX-7 @ui
    Scenario: A dragged hex ignores snapping
      Given Alice uses snapping on
      When Alice drags a box with the hex tool from (103, 97) to (153, 117)
      Then Alice's model contains a flat hex at (103, 97) with size 50

    @HEX-11 @UI-33d @ui
    Scenario: A dragged hex leaves the hex tool's size
      Given Alice dragged a box with the hex tool from (100, 100) to (150, 120)
      When Alice selects the hex tool
      Then Alice's hex options show "flat-top" at size "4" with fill "#d9d2c3"

    @HEX-3 @HEX-11 @ui
    Scenario: A drag from a hex draws a new hex
      Given a flat hex "Tile" at (100, 100) with size 40
      When Alice drags a box with the hex tool from (110, 110) to (160, 130)
      Then Alice's model contains a flat hex at (110, 110) with size 50
      And Alice's drawn box for "Tile" runs from (100, 100) to (140, 134.6410)

    @HEX-3 @UI-67c @ui
    Scenario: A slightly moved click with the hex tool stamps a hex of the tool's size
      Given Alice turned snapping off
      When Alice clicks (87, 76) with the hex tool, moving (3, 3) screen pixels before the release
      Then Alice's model contains a flat hex at (67, 58.6795) with size 40
      And Alice sent exactly 1 op during the gesture

    @UI-25 @HEX-11 @ui
    Scenario: Drawing a hex shows its size
      When Alice holds a box with the hex tool from (100, 100) to (150, 120) without releasing
      Then Alice's size readout shows "5 × 4.33 sq"

    @HEX-12 @ui
    Scenario Outline: The popover edits a hex size
      Given a <orientation> hex "Tile" at (100, 100) with size 40
      And Alice selected "Tile"
      When Alice types size 6 in the popover
      Then Alice's model contains a <orientation> hex at (100, 100) with size 60

      Examples:
        | orientation |
        | flat        |
        | pointy      |

    @HEX-12 @OBJ-19b @ui
    Scenario: An uneven typed hex size stays regular
      Given a flat hex "Tile" at (100, 100) with size 40
      And Alice selected "Tile"
      When Alice types size 4.567 in the popover
      Then Alice has no notices
      And Alice's model contains a flat hex at (100, 100) with size 45.67

    @HEX-12 @ui
    Scenario: A non-positive hex size is refused
      Given a flat hex "Tile" at (100, 100) with size 40
      And Alice selected "Tile"
      When Alice types size 0 in the popover
      Then the popover shows size "4"
      And Alice sent no op during the gesture
      And Alice has no notices

  Rule: Children and copies

    Background:
      Given a board open for Alice in a new chamber

    @ROOM-2 @ROOM-3b @ROOM-3c @ui
    Scenario Outline: A note drop uses the smaller container box
      Given a <room setup>
      And a flat hex "Tile" at (100, 100) with size 40 and z 2
      And a note "Scrap" at (190, 150) sized 10 by 10
      And Alice turned snapping off
      When Alice drags "Scrap" so its center lands at <at>
      Then "Scrap" is a child of "<parent>" in Alice's model

      Examples:
        | room setup                                                                             | at         | parent |
        | poly room "Hall" at (90, 87) sized 60 by 60 with points (0, 0) (1, 0.9) (1, 1) (0, 0.1) | (120, 117) | Tile   |
        | rect room "Hall" at (100, 100) sized 40 by 34.64101615137754 with z 3                   | (120, 117) | Hall   |
        | rect room "Hall" at (85, 85) sized 90 by 90                                             | (102, 102) | Hall   |

    @ROOM-3b @UI-26g @ui
    Scenario: A POI on a room wall belongs to the room
      Given a rect room "Hall" at (20, 80) sized 80 by 90
      And a flat hex "Tile" at (81, 100) with size 40
      When Alice clicks (102, 115) with the POI tool
      Then Alice's render list has the center of the new POI at (100, 115)
      And the new POI is a child of "Hall" in Alice's model

    @UI-26e @HEX-1 @ui
    Scenario: A hex edge does not snap a POI
      Given a flat hex "Tile" at (100, 100) with size 40
      When Alice clicks (136, 107) with the POI tool
      Then Alice's render list has the center of the new POI at (135, 105)

    @FRAME-4 @FRAME-5 @OBJ-2b @ui
    Scenario: A drawn frame adopts a hex as a unit
      Given a flat hex "Tile" at (100, 100) with size 40
      And a note "Scrap" at (5, 6) inside "Tile"
      When Alice drags a box with the frame tool from (80, 80) to (180, 170)
      Then "Tile" is a child of the new frame in Alice's model
      And "Scrap" is a child of "Tile" in Alice's model
      And "Scrap" is at (5, 6) in Alice's model

    @ROOM-8 @ROOM-8b @UI-85 @UI-13 @HEX-9 @ui
    Scenario: A hex draws beneath its child
      Given a flat hex "Tile" at (100, 100) with size 40 and z 50
      And a note "Scrap" at (10, 10) with z 1 inside "Tile"
      When Alice selects "Tile"
      Then Alice's board draws "Tile" beneath "Scrap"
      And the popover names the layer "beneath"
      And the popover shows only "size, color, label, front, back, delete"

    @UI-34i @UI-34h @UI-34o @ui
    Scenario: A pasted framed hex retains its descendants
      Given a frame "Keep" at (20, 20) sized 100 by 85
      And a flat hex "Tile" at (20, 20) with size 40 inside "Keep"
      And a note "Scrap" at (10, 10) inside "Tile"
      And a line "Rope" from (50, 50) to "Scrap" inside "Tile"
      And Alice selected "Keep"
      And Alice pressed Ctrl+C
      When Alice presses Ctrl+V with the pointer at (200, 140)
      Then "the new hex" is a child of "the new frame" in Alice's model
      And "the new note" is a child of "the new hex" in Alice's model
      And "the new note" is at (10, 10) in Alice's model
      And "the new line" is a child of "the new hex" in Alice's model
      And the last end of "the new line" is attached to "the new note" in Alice's model
      And the selection is "the new frame"
      And Alice has fresh copies of "Keep, Tile, Scrap, Rope"

    @HEX-7 @HEX-10 @UI-34e @ui
    Scenario Outline: A mixed paste snaps the copied lead
      Given a flat hex "Tile" at (60, 34.6410161514) with size 40
      And a POI "Altar" at (150, 100) sized 4 by 4
      And Alice selected "<order>"
      And Alice pressed Ctrl+C
      When Alice presses Ctrl+V with the pointer at (133, 87.25)
      Then Alice's render list has the center of "the new hex" at <hex center>
      And Alice's render list has the center of "the new poi" at <poi center>

      Examples:
        | order       | hex center     | poi center     |
        | Tile, Altar | (110, 69.2820) | (182, 119.3205) |
        | Altar, Tile | (108, 69.9615) | (180, 120)      |

    @HEX-10 @UI-48c @UI-48d @ui
    Scenario Outline: A hex-led duplicate lands beside the original
      Given a <orientation> hex "Tile" at <anchor> with size 40
      And a POI "Altar" at (150, 100) sized 4 by 4
      And Alice selected "Tile, Altar"
      When Alice presses Ctrl+D
      Then Alice's render list has the center of "the new hex" at <hex center>
      And Alice's render list has the center of "the new poi" at <poi center>
      And Alice has fresh copies of "Tile, Altar"

      Examples:
        | orientation | anchor              | hex center    | poi center     |
        | flat        | (60, 34.6410161514)  | (110, 69.282) | (182, 119.3205) |
        | pointy      | (34.6410161514, 60)  | (69.282, 110) | (169.3205, 132) |

    @HEX-10 @UI-34f @ui
    Scenario Outline: An off-board hex paste lands beside the original
      Given a flat hex "Tile" at (60, 34.6410161514) with size 40
      And Alice uses snapping <snap>
      And Alice selected "Tile"
      And Alice pressed Ctrl+C
      And Alice moved the pointer off the board
      When Alice presses Ctrl+V
      Then Alice's render list has the center of "the new hex" at <center>
      And Alice has fresh copies of "Tile"

      Examples:
        | snap | center         |
        | on   | (110, 69.2820) |
        | off  | (90, 61.9615)  |
