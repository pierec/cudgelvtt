@line
Feature: Lines
  A line connects two ends, each free on the board or attached to an object that it follows.

  Rule: Server behavior

    Background:
      Given a chamber with Alice and Bob connected
      And a rect room "Hall" at (100, 100) sized 40 by 20

    @OBJ-2b @mapping @http
    Scenario: A line can be added inside a room
      When Alice adds a line "Rope" anchored at (5, 5) from (5, 5) to (30, 15) inside "Hall"
      Then Bob receives "Rope" at (5, 5) inside "Hall"

    @ROOM-4 @mapping @http
    Scenario: A line can be moved into a room
      Given a line "Rope" anchored at (110, 105) from (110, 105) to (130, 115)
      When Alice patches "Rope" with parent "Hall" at (10, 5)
      Then Bob receives an update of "Rope" with parent "Hall" at (10, 5)

    @OPS-14 @mapping @http
    Scenario: A line naming a note as its parent is refused
      Given a note "Scrap" at (300, 300)
      When Alice adds a line "Rope" with parent "Scrap"
      Then the op is rejected with status 422 and code "parent_not_container"

    @LINE-2 @mapping @http
    Scenario Outline: A line end can attach to any other kind of object
      Given a valid <kind> "Thing"
      When Alice adds a line "Rope" from (0, 0) to "Thing"
      Then Bob receives "Rope" with its last end attached to "Thing"

      Examples:
        | kind    |
        | room    |
        | note    |
        | image   |
        | poi     |

    @LINE-2 @OPS-10y @mapping @http
    Scenario: A line end cannot attach to another line
      Given a line "Rope" from (0, 0) to (40, 20)
      When Alice adds a line "Cord" from (0, 0) to "Rope"
      Then the op is rejected with status 422 and code "invalid_attachment"

    @LINE-2 @OPS-10y @mapping @http
    Scenario: A line end cannot attach to a frame
      Given a frame "Keep" at (100, 100) sized 200 by 150
      When Alice adds a line "Rope" from (0, 0) to "Keep"
      Then the op is rejected with status 422 and code "invalid_attachment"

    @LINE-3 @mapping @http
    Scenario: The snapshot keeps the attachment reference
      Given a line "Rope" from (10, 20) to "Hall"
      When Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Rope" with its last end attached to "Hall"

    @LINE-3 @mapping @http
    Scenario: A room move leaves the attachment reference untouched
      Given a line "Rope" from (10, 20) to "Hall"
      When Alice moves "Hall" to (500, 500)
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Rope" with its last end attached to "Hall"

    @LINE-3b @mapping @http
    Scenario: A room move sends no line op
      Given a line "Rope" from (10, 20) to "Hall"
      When Alice moves "Hall" to (500, 500)
      Then Bob receives exactly 1 op

    @LINE-3b @mapping @http
    Scenario: Moving an attached note into a room sends no line op
      Given a note "Scrap" at (300, 300)
      And a line "Rope" from (10, 20) to "Scrap"
      When Alice patches "Scrap" with parent "Hall" at (3, 4)
      Then Bob receives exactly 1 op

    @LINE-4 @mapping @http
    Scenario: Deleting an object frees attached ends in the stored state
      Given a line "Rope" anchored at (10, 20) from (10, 20) to "Hall"
      When Alice deletes "Hall"
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Rope" with a Free last end at dx 110 and dy 90

    @LINE-4b @mapping @http
    Scenario: The delete event carries the line conversion
      Given a line "Rope" anchored at (10, 20) from (10, 20) to "Hall"
      When Alice deletes "Hall"
      Then Bob's delete event for "Hall" has an effect on "Rope" whose last end is Free at dx 110 and dy 90

    @LINE-4b @mapping @http
    Scenario: A line conversion carries only the line's ends
      Given a line "Rope" anchored at (10, 20) from (10, 20) to "Hall" labelled "North road"
      When Alice deletes "Hall"
      Then Bob's delete event for "Hall" has an effect on "Rope" carrying only its ends

    @LINE-4 @LINE-4b @mapping @http
    Scenario: A deleted child frees ends at its world center
      Given a note "Scrap" at (5, 6) sized 10 by 10 inside "Hall"
      And a line "Rope" anchored at (10, 20) from (10, 20) to "Scrap"
      When Alice deletes "Scrap"
      Then Bob's delete event for "Scrap" has an effect on "Rope" whose last end is Free at dx 100 and dy 91

    @LINE-4c @ROOM-6c @mapping @http
    Scenario: A cascaded child frees its line ends
      Given a note "Scrap" at (5, 6) sized 10 by 10 inside "Hall"
      And a line "Rope" anchored at (10, 20) from (10, 20) to "Scrap"
      When Alice deletes "Hall"
      Then Bob's delete event for "Hall" has an effect on "Rope" whose last end is Free at dx 100 and dy 91

    @LINE-4e @ROOM-6c @mapping @http
    Scenario: A cascaded line is not converted
      Given a note "Scrap" at (5, 6) sized 10 by 10 inside "Hall"
      And a line "Rope" anchored at (2, 2) from (2, 2) to "Scrap" inside "Hall"
      When Alice deletes "Hall"
      Then Bob's op event has empty effects

    @LINE-4 @OBJ-2b @mapping @http
    Scenario: A delete frees a child line's end against its anchor
      Given a note "Scrap" at (120, 105) sized 10 by 10
      And a line "Rope" anchored at (2, 2) from (2, 2) to "Scrap" inside "Hall"
      When Alice deletes "Scrap"
      Then Bob's delete event for "Scrap" has an effect on "Rope" whose last end is Free at dx 23 and dy 8

    @LINE-4 @LINE-4d @curves @mapping @http
    Scenario: A delete keeps the bends of a freed line
      Given a line "Rope" anchored at (10, 20) from (10, 20) to "Hall" bending at (60, 160)
      When Alice deletes "Hall"
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Rope" with a bend at dx 50 and dy 140

  Rule: Client behavior

    Background:
      Given a board open for Alice in a new chamber
      And a rect room "Hall" at (100, 100) sized 40 by 20

    @LINE-3b @UI-17 @mapping @ui
    Scenario: An attached end follows a moved room
      Given a line "Rope" from (300, 300) to "Hall"
      When another member moves "Hall" to (500, 100)
      Then Alice's render list places the last end of "Rope" at world (520, 110)

    @LINE-6 @LINE-3b @curves @mapping @ui
    Scenario: A line's bends stay put when its room moves
      Given a line "Rope" from (300, 300) to "Hall" bending at (250, 150)
      When another member moves "Hall" to (500, 100)
      Then Alice's render list draws "Rope" as a curve through (300, 300) (250, 150) (520, 110)

    @LINE-3b @mapping @ui
    Scenario: An attached end follows a resized room
      Given a line "Rope" from (300, 300) to "Hall"
      When another member resizes "Hall" to 80 by 20
      Then Alice's render list places the last end of "Rope" at world (140, 110)

    @LINE-3b @ROOM-5 @mapping @ui
    Scenario: An end attached to a child follows its room
      Given a note "Scrap" at (5, 6) sized 10 by 10 inside "Hall"
      And a line "Rope" from (300, 300) to "Scrap"
      When another member moves "Hall" to (200, 100)
      Then Alice's render list places the last end of "Rope" at world (210, 111)

    @LINE-4b @mapping @ui
    Scenario: The client applies the line conversion
      Given a line "Rope" anchored at (10, 20) from (10, 20) to "Hall"
      When another member deletes "Hall"
      Then the last end of "Rope" is Free at (120, 110) in Alice's model

    @LINE-4b @mapping @ui
    Scenario: A freed line keeps its label
      Given a line "Rope" anchored at (10, 20) from (10, 20) to "Hall" labelled "North road"
      When another member deletes "Hall"
      Then "Rope" is labelled "North road" in Alice's model

    @LINE-4c @mapping @ui
    Scenario: The client applies a cascaded line conversion
      Given a note "Scrap" at (5, 6) sized 10 by 10 inside "Hall"
      And a line "Rope" from (300, 300) to "Scrap"
      When another member deletes "Hall"
      Then the last end of "Rope" is Free at (110, 111) in Alice's model

    @LINE-5 @mapping @ui
    Scenario: Releasing an end over an object attaches it
      Given a line "Rope" from (200, 150) to (230, 150)
      When Alice drags the last end of "Rope" to (125, 105)
      Then the last end of "Rope" is attached to "Hall" in Alice's model

    @LINE-5 @UI-16 @mapping @ui
    Scenario: A freshly drawn line attaches its last end
      When Alice drags with the line tool from (200, 150) to (125, 105)
      Then the last end of the new line is attached to "Hall" in Alice's model

    @LINE-5 @UI-16 @mapping @ui
    Scenario: A freshly drawn line attaches its first end
      When Alice drags with the line tool from (125, 105) to (200, 150)
      Then the first end of the new line is attached to "Hall" in Alice's model

    @LINE-5 @mapping @ui
    Scenario: A line end released on a frame's border stays free
      Given a frame "Keep" at (20, 20) sized 60 by 40
      And a line "Rope" from (200, 150) to (230, 150)
      When Alice drags the last end of "Rope" to (50, 60)
      Then the last end of "Rope" is Free in Alice's model

    @LINE-5 @mapping @ui
    Scenario: The topmost object under the end wins
      Given a note "Scrap" at (110, 100) sized 20 by 20
      And a line "Rope" from (200, 150) to (230, 150)
      When Alice drags the last end of "Rope" to (120, 110)
      Then the last end of "Rope" is attached to "Scrap" in Alice's model

    @LINE-5 @mapping @ui
    Scenario: An object under the end wins over a nearer one
      Given a rect room "Cavern" at (160, 40) sized 60 by 60
      And a note "Scrap" at (190, 70) sized 10 by 10
      And a line "Rope" from (200, 150) to (230, 150)
      When Alice drags the last end of "Rope" to (195, 67)
      Then the last end of "Rope" is attached to "Cavern" in Alice's model

    @LINE-5 @mapping @ui
    Scenario: The nearest outline wins near several objects
      Given a note "Scrap" at (100, 130) sized 40 by 10
      And a line "Rope" from (200, 150) to (230, 150)
      When Alice drags the last end of "Rope" to (120, 126)
      Then the last end of "Rope" is attached to "Scrap" in Alice's model

    @LINE-5 @mapping @ui
    Scenario: A line end never attaches to another line
      Given a line "Cord" from (180, 100) to (180, 160)
      And a line "Rope" from (210, 130) to (230, 130)
      When Alice drags the last end of "Rope" to (180, 130)
      Then the last end of "Rope" is Free in Alice's model

    @LINE-5 @LINE-5b @mapping @ui
    Scenario: An end within half a square attaches
      Given a line "Rope" from (200, 150) to (230, 150)
      When Alice drags the last end of "Rope" to (122, 96)
      Then the last end of "Rope" is attached to "Hall" in Alice's model

    @LINE-5b @mapping @ui
    Scenario: An end beyond half a square stays free
      Given a line "Rope" from (200, 150) to (230, 150)
      When Alice drags the last end of "Rope" to (122, 94)
      Then the last end of "Rope" is Free in Alice's model

    @LINE-5 @LINE-5b @mapping @ui
    Scenario: Snap distance is measured to the drawn outline
      Given an ellipse room "Pool" at (200, 100) sized 40 by 40
      And a line "Rope" from (200, 150) to (230, 150)
      When Alice drags the last end of "Rope" to (197, 97)
      Then the last end of "Rope" is Free in Alice's model

    @LINE-5c @UI-8b @mapping @ui
    Scenario: An end released away from every object is free on the grid
      Given a line "Rope" from (200, 150) to (230, 150)
      When Alice drags the last end of "Rope" to (173, 157)
      Then the last end of "Rope" is Free at (170, 160) in Alice's model

    @LINE-5c @mapping @ui
    Scenario: A free end keeps its exact position with snapping off
      Given Alice turned snapping off
      And a line "Rope" from (200, 150) to (230, 150)
      When Alice drags the last end of "Rope" to (173, 157)
      Then the last end of "Rope" is Free at (173, 157) in Alice's model

    @LINE-5c @mapping @ui
    Scenario: Dragging an attached end away detaches it
      Given a line "Rope" from (200, 150) to "Hall"
      When Alice drags the last end of "Rope" to (190, 60)
      Then the last end of "Rope" is Free at (190, 60) in Alice's model

    @LINE-7 @ROOM-2b @mapping @ui
    Scenario: Dragging a line end into a room parents the line
      Given a note "Scrap" at (2, 2) sized 10 by 10 inside "Hall"
      And a line "Rope" from "Scrap" to (200, 150)
      When Alice drags the last end of "Rope" to (130, 110)
      Then "Rope" is a child of "Hall" in Alice's model

    @LINE-7 @ROOM-3d @mapping @ui
    Scenario: Dragging a line end out of a room unparents the line
      Given a note "Scrap" at (2, 2) sized 10 by 10 inside "Hall"
      And a line "Rope" from "Scrap" to "Hall" inside "Hall"
      When Alice drags the last end of "Rope" to (200, 150)
      Then "Rope" has no parent in Alice's model

    @ROOM-3 @ROOM-2b @mapping @ui
    Scenario: Dragging a line into a room parents it
      Given Alice turned snapping off
      And a rect room "Cavern" at (150, 30) sized 80 by 60
      And a line "Rope" anchored at (100, 150) from (100, 150) to (130, 150)
      When Alice drags "Rope" by (60, -90)
      Then "Rope" is a child of "Cavern" in Alice's model

    @LINE-7b @curves @mapping @ui
    Scenario: Dragging a bend out of a room keeps the line's parent
      Given a note "Scrap" at (2, 2) sized 10 by 10 inside "Hall"
      And a line "Rope" from "Scrap" to "Hall" bending at (30, 2) inside "Hall"
      When Alice drags the bend of "Rope" at (130, 102) to (200, 150)
      Then "Rope" is a child of "Hall" in Alice's model

    @LINE-6 @ROOM-5 @curves @mapping @ui
    Scenario: A line inside a room moves with the room
      Given a line "Rope" anchored at (5, 5) from (5, 5) to (35, 15) bending at (20, 5) inside "Hall"
      When another member moves "Hall" to (500, 100)
      Then Alice's render list draws "Rope" as a curve through (505, 105) (520, 105) (535, 115)

  @LINE-8 @decorations @curves @mapping @ui
  Scenario: A double line is drawn as two rails beside its curve
    Given a line "Rope" from (200, 200) to (400, 200) bending at (300, 260) with decorations "double"
    Then Alice's render list draws "Rope" as two rails, one on each side of its path

  @LINE-8 @LINE-9 @decorations @mapping @ui
  Scenario: A line without decorations has no rails or ticks
    Given a line "Rope" from (200, 200) to (400, 200) bending at (300, 260)
    Then Alice's render list draws "Rope" without rails or ticks

  @LINE-8b @decorations @mapping @ui
  Scenario: A double line's rails keep their on-screen distance when zoomed
    Given a line "Rope" from (200, 200) to (400, 200) with decorations "double"
    And Alice noted the on-screen distance of the rails of "Rope" from its path
    When Alice clicks the "zoom +" button
    Then the rails of "Rope" lie the noted on-screen distance from its path

  @LINE-9 @decorations @curves @mapping @ui
  Scenario: A crossed line is drawn with two ticks across its path
    Given a line "Rope" from (200, 200) to (400, 200) bending at (300, 260) with decorations "crossed"
    Then Alice's render list crosses "Rope" with two ticks at right angles to its path

  @LINE-9 @decorations @mapping @ui
  Scenario: Each tick of a crossed line sits nearer an end than the middle
    Given a line "Rope" from (200, 200) to (400, 200) labelled "Old road" with decorations "crossed"
    Then each tick of "Rope" crosses its path nearer an end than its middle

  @LINE-9 @decorations @mapping @ui
  Scenario: A short crossed line keeps one tick near each end
    Given a line "Rope" from (200, 200) to (204, 200) with decorations "crossed"
    Then each tick of "Rope" crosses its path nearer an end than its middle

  @LINE-9 @UI-17e @decorations @mapping @ui
  Scenario: A crossed line attached to a room places its ticks on the drawn path
    Given a line "Rope" from (200, 110) to "Hall" with decorations "crossed"
    Then Alice's render list crosses "Rope" with two ticks at right angles to its path

  @LINE-8 @LINE-9 @decorations @mapping @ui
  Scenario: A double crossed line has both rails and ticks
    Given a line "Rope" from (200, 200) to (400, 200) with decorations "double, crossed"
    Then Alice's render list draws "Rope" as two rails, one on each side of its path
    And Alice's render list crosses "Rope" with two ticks at right angles to its path
