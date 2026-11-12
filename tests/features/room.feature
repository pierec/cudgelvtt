@room
Feature: Room semantics
  Rooms contain objects, have doors, and define the wall geometry corridors attach to.

  Rule: Containment

    Background:
      Given a board open for Alice in a new chamber

    @ROOM-1 @ROOM-3 @ui
    Scenario: A note dropped in a room becomes its child
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      And a note "Scrap" at (10, 10) sized 10 by 10
      When Alice drags "Scrap" so its center lands at (150, 150)
      Then "Scrap" is a child of "Hall" in Alice's model

    @ROOM-4 @ui
    Scenario: A drop into a room keeps the object where it was dropped
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      And Alice turned snapping off
      And a note "Scrap" at (10, 10) sized 10 by 10
      When Alice drags "Scrap" so its center lands at (150, 150)
      Then Alice's render list has the center of "Scrap" at (150, 150)

    @ROOM-4 @ui
    Scenario: A drop out of a room keeps the object where it was dropped
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      And Alice turned snapping off
      And a note "Scrap" at (10, 10) sized 10 by 10 inside "Hall"
      When Alice drags "Scrap" so its center lands at (500, 500)
      Then Alice's render list has the center of "Scrap" at (500, 500)

    @OBJ-2b @ROOM-5 @ui
    Scenario: A child follows its moved room on screen
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      And a note "Scrap" at (10, 10) sized 10 by 10 inside "Hall"
      When another member moves "Hall" to (300, 400)
      Then Alice's render list has the center of "Scrap" at (315, 415)

    @ROOM-2 @ui
    Scenario Outline: Containment follows the room outline
      Given a <shape> room "Hall" at (100, 100) sized 100 by 100
      And Alice turned snapping off
      And a note "Scrap" at (10, 10) sized 10 by 10
      When Alice drags "Scrap" so its center lands at (<x>, <y>)
      Then "Scrap" <result> a child of "Hall" in Alice's model

      Examples:
        | shape    | x   | y   | result |
        | rect     | 105 | 105 | is     |
        | ellipse  | 105 | 105 | is not |
        | ellipse  | 150 | 105 | is     |
        | triangle | 105 | 105 | is not |
        | triangle | 150 | 105 | is     |
        | hex      | 105 | 105 | is not |
        | hex      | 150 | 105 | is     |

    @ROOM-2 @ui
    Scenario: A center exactly on the wall counts as inside
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      And Alice turned snapping off
      And a note "Scrap" at (10, 10) sized 10 by 10
      When Alice drags "Scrap" so its center lands at (100, 150)
      Then "Scrap" is a child of "Hall" in Alice's model

    @ROOM-3 @ui
    Scenario: Passing over a room during a drag leaves no parent
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      And a note "Scrap" at (10, 10) sized 10 by 10
      When Alice drags "Scrap" across "Hall" so its center lands at (500, 500)
      Then "Scrap" has no parent in Alice's model

    @ROOM-3 @ui
    Scenario: A note created inside a room is its child
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      When Alice places a new note with the note tool at (110, 110)
      Then the new note is a child of "Hall" in Alice's model

    @ROOM-3b @ui
    Scenario: The smallest overlapping room wins
      Given a rect room "Cavern" at (0, 0) sized 300 by 300 with z 2
      And a rect room "Closet" at (100, 100) sized 50 by 50 with z 1
      And a note "Scrap" at (400, 400) sized 10 by 10
      When Alice drags "Scrap" so its center lands at (120, 120)
      Then "Scrap" is a child of "Closet" in Alice's model

    @ROOM-3c @ui
    Scenario: An area tie goes to the topmost room
      Given a rect room "Under" at (100, 100) sized 50 by 50 with z 1
      And a rect room "Over" at (100, 100) sized 50 by 50 with z 2
      And a note "Scrap" at (400, 400) sized 10 by 10
      When Alice drags "Scrap" so its center lands at (120, 120)
      Then "Scrap" is a child of "Over" in Alice's model

    @ROOM-3d @ui
    Scenario: Dragging a child out unparents it
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      And a note "Scrap" at (10, 10) sized 10 by 10 inside "Hall"
      When Alice drags "Scrap" so its center lands at (500, 500)
      Then "Scrap" has no parent in Alice's model

    @ROOM-1b @ROOM-3e @ui
    Scenario: A room dropped in a larger room stays world-parented
      Given a rect room "Cavern" at (0, 0) sized 300 by 300
      And a rect room "Hut" at (400, 400) sized 40 by 40
      When Alice drags "Hut" so its center lands at (100, 100)
      Then "Hut" has no parent in Alice's model

    @ROOM-8 @ui
    Scenario: Children draw directly above their room
      Given a rect room "Low" at (0, 0) sized 100 by 100 with z 1
      And a note "Child" at (5, 5) sized 10 by 10 with z 100 inside "Low"
      And a rect room "High" at (200, 0) sized 100 by 100 with z 2
      Then Alice's draw order is "Low, Child, High"

  Rule: Server handling of containment

    Background:
      Given a chamber with Alice and Bob connected

    @ROOM-1 @OPS-10a @http
    Scenario: A note cannot be the parent of an object
      Given a note "Box" at (0, 0)
      When Alice adds a note "Scrap" at (1, 1) with parent "Box"
      Then the op is rejected with status 422 and code "parent_not_room"

    @ROOM-1b @OPS-10b @http
    Scenario: A room cannot have a parent
      Given a rect room "Hall" at (0, 0) sized 40 by 20
      When Alice adds a rect room "Hut" with parent "Hall"
      Then the op is rejected with status 422 and code "room_cannot_have_parent"

    @ROOM-4 @OPS-10l @http
    Scenario Outline: A reparent patch needs both coordinates
      Given a rect room "Hall" at (0, 0) sized 40 by 20
      And a note "Scrap" at (1, 1)
      When Alice patches "Scrap" with parent "Hall" and <coordinates>
      Then the op is rejected with status 422 and code "parent_without_coordinates"

      Examples:
        | coordinates |
        | only x      |
        | only y      |
        | neither     |

    @ROOM-4 @http
    Scenario: A complete reparent patch applies
      Given a rect room "Hall" at (0, 0) sized 40 by 20
      And a note "Scrap" at (1, 1)
      When Alice patches "Scrap" with parent "Hall" at (3, 4)
      Then Bob receives an update of "Scrap" with parent "Hall" at (3, 4)

    @ROOM-5 @http
    Scenario: Moving a room is a single op
      Given a rect room "Hall" at (100, 100) sized 40 by 20
      And a note "Scrap" at (5, 6) inside "Hall"
      When Alice moves "Hall" to (300, 400)
      Then Bob receives exactly 1 op

    @ROOM-6 @http
    Scenario: Deleting a room converts children to world coordinates
      Given a rect room "Hall" at (100, 100) sized 40 by 20
      And a note "Scrap" at (5, 6) inside "Hall"
      When Alice deletes "Hall"
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Scrap" at (105, 106) with no parent

    @ROOM-6b @http
    Scenario: The delete event carries child conversions
      Given a rect room "Hall" at (100, 100) sized 40 by 20
      And a note "Scrap" at (5, 6) inside "Hall"
      When Alice deletes "Hall"
      Then Bob's delete event for "Hall" has an effect on "Scrap" with parent "" at (105, 106)

    @ROOM-6b @ui
    Scenario: The client applies delete effects
      Given a board open for Alice containing a rect room "Hall" at (100, 100) sized 40 by 20
      And a note "Scrap" at (5, 6) inside "Hall"
      When another member deletes "Hall"
      Then "Scrap" has no parent in Alice's model
      And "Scrap" is at (105, 106) in Alice's model

    @ROOM-7 @http
    Scenario: Shrinking a room strands children without changing them
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      And a note "Scrap" at (90, 90) inside "Hall"
      When Alice resizes "Hall" to 20 by 20
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Scrap" at (90, 90) inside "Hall"

  Rule: Doors

    Background:
      Given a chamber with Alice and Bob connected

    @ROOM-11b @OPS-10m @http
    Scenario: Two doors cannot share a number
      When Alice adds a rect room "Hall" with doors:
        | side | t   | n |
        | N    | 0.2 | 1 |
        | E    | 0.5 | 1 |
      Then the op is rejected with status 422 and code "duplicate_door_number"

    @ROOM-13 @mapping @http
    Scenario: An ellipse takes several doors on one side
      When Alice adds an ellipse room "Hall" with doors:
        | side | t    | n |
        | N    | 0.02 | 1 |
        | N    | 0.98 | 2 |
      Then Bob receives "Hall" with 2 doors

    @ROOM-13 @http
    Scenario: A rect allows several doors on one wall
      When Alice adds a rect room "Hall" with doors:
        | side | t   | n |
        | N    | 0.2 | 1 |
        | N    | 0.8 | 2 |
      Then Bob receives "Hall" with 2 doors

    @ROOM-13 @mapping @http
    Scenario: A room with doors sharing a wall can become an ellipse
      Given a rect room "Hall" at (0, 0) sized 40 by 20 with doors:
        | side | t   | n |
        | N    | 0.2 | 1 |
        | N    | 0.8 | 2 |
      When Alice changes the shape of "Hall" to "ellipse"
      Then the op is applied

    @ROOM-14 @http
    Scenario: A door edit replaces the whole array
      Given a rect room "Hall" at (0, 0) sized 40 by 20 with doors:
        | side | t   | n |
        | N    | 0.2 | 1 |
        | E    | 0.5 | 2 |
      When Alice replaces the doors of "Hall" with:
        | side | t   | n |
        | E    | 0.5 | 2 |
      Then Bob receives "Hall" with 1 door numbered 2

  Rule: Door interaction

    Background:
      Given a board open for Alice in a new chamber

    @ROOM-11b @UI-6 @ui
    Scenario: The first door is number 1
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      And Alice selected "Hall"
      When Alice clicks the north wall of "Hall" with the door tool
      Then "Hall" has a door numbered 1 in Alice's model

    @ROOM-11b @ui
    Scenario: The next door takes the highest number plus one
      Given a rect room "Hall" at (100, 100) sized 100 by 100 with door numbers "2, 5"
      And Alice selected "Hall"
      When Alice clicks the south wall of "Hall" with the door tool
      Then "Hall" has a door numbered 6 in Alice's model

    @ROOM-11c @mapping @ui
    Scenario: An unlabelled door shows its number
      Given a rect room "Hall" at (100, 100) sized 100 by 100 with door numbers "3"
      Then Alice's render list labels the door of "Hall" with "3"

    @ROOM-11c @mapping @ui
    Scenario: A labelled door shows its label
      Given a rect room "Hall" at (100, 100) sized 100 by 100 with doors:
        | side | t   | n | label |
        | N    | 0.5 | 3 | Gate  |
      Then Alice's render list labels the door of "Hall" with "Gate"

    @ROOM-12b @mapping @ui
    Scenario: Dragging a door adjusts its position
      Given a rect room "Hall" at (100, 100) sized 100 by 100 with a north door at t 0.5
      When Alice drags that door to t 0.2 with the door tool
      Then the north door of "Hall" is at t 0.2 in Alice's model

    @ROOM-12b @mapping @ui
    Scenario: A dragged door follows the outline around a corner
      Given a rect room "Hall" at (100, 100) sized 100 by 100 with a north door at t 0.5
      When Alice drags that door to (205, 130) with the door tool
      Then the east door of "Hall" is at t 0.3 in Alice's model

    @ROOM-12c @mapping @ui
    Scenario: A door lands at the clicked point
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      And Alice turned snapping off
      When Alice clicks (133, 105) with the door tool
      Then the north door of "Hall" is at t 0.33 in Alice's model

    @ROOM-12d @mapping @ui
    Scenario: A door snaps to the grid along a straight wall
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      When Alice clicks (133, 105) with the door tool
      Then the north door of "Hall" is at t 0.3 in Alice's model

    @ROOM-10d @ROOM-10e @mapping @ui
    Scenario Outline: An ellipse door sits at the clicked angle
      Given an ellipse room "Pool" at (100, 100) sized 100 by 100
      When Alice clicks (<x>, <y>) with the door tool
      Then the door of "Pool" is at t <t> on side "<side>" in Alice's model

      Examples:
        | x       | y       | t      | side |
        | 173.511 | 117.639 | 0.1    | NE   |
        | 163.681 | 112.412 | 0.0556 | N    |
        | 150     | 190     | 0.5    | S    |

    @UI-6b @ui
    Scenario: Clicking a door with the door tool removes it
      Given a rect room "Hall" at (100, 100) sized 100 by 100 with a north door at t 0.5
      And Alice selected "Hall"
      When Alice clicks that door with the door tool
      Then "Hall" has no doors in Alice's model

  Rule: Wall geometry resolves identically on the server

    Background:
      Given a chamber with Alice and Bob connected
      And a corridor anchor at (10, 20)

    @ROOM-10 @ROOM-10c @CORR-4 @http
    Scenario Outline: Rect walls resolve by side
      Given a rect room "R" at (100, 100) sized 40 by 20
      And a corridor attached to side "<side>" of "R" at t 0.25
      When Alice deletes "R"
      Then Bob's delete event places the endpoint at world (<x>, <y>)

      Examples:
        | side | x   | y   |
        | N    | 110 | 100 |
        | NE   | 140 | 105 |
        | E    | 140 | 105 |
        | SE   | 130 | 120 |
        | S    | 130 | 120 |
        | SW   | 100 | 115 |
        | W    | 100 | 115 |
        | NW   | 110 | 100 |

    @ROOM-10 @ROOM-10b @ROOM-10c @CORR-4 @http
    Scenario Outline: Triangle walls resolve by side
      Given a triangle room "R" at (100, 100) sized 40 by 20
      And a corridor attached to side "<side>" of "R" at t 0.25
      When Alice deletes "R"
      Then Bob's delete event places the endpoint at world (<x>, <y>)

      Examples:
        | side | x   | y   |
        | N    | 125 | 105 |
        | NE   | 125 | 105 |
        | E    | 125 | 105 |
        | SE   | 130 | 120 |
        | S    | 130 | 120 |
        | SW   | 130 | 120 |
        | W    | 105 | 115 |
        | NW   | 105 | 115 |

    @ROOM-10 @ROOM-10b @ROOM-10c @CORR-4 @http
    Scenario Outline: Hex walls resolve by side
      Given a hex room "R" at (100, 100) sized 40 by 20
      And a corridor attached to side "<side>" of "R" at t 0.25
      When Alice deletes "R"
      Then Bob's delete event places the endpoint at world (<x>, <y>)

      Examples:
        | side | x     | y     |
        | N    | 115   | 100   |
        | NE   | 132.5 | 102.5 |
        | E    | 137.5 | 112.5 |
        | SE   | 137.5 | 112.5 |
        | S    | 125   | 120   |
        | SW   | 107.5 | 117.5 |
        | W    | 102.5 | 107.5 |
        | NW   | 102.5 | 107.5 |

    @ROOM-10 @ROOM-10d @CORR-4 @mapping @http
    Scenario Outline: Ellipse wall points resolve by angle
      Given an ellipse room "R" at (100, 100) sized 40 by 20
      And a corridor attached to side "<side>" of "R" at t <t>
      When Alice deletes "R"
      Then Bob's delete event places the endpoint at world (<x>, <y>)

      Examples:
        | side | t     | x       | y       |
        | N    | 0     | 120     | 100     |
        | NE   | 0.125 | 134.142 | 102.929 |
        | E    | 0.25  | 140     | 110     |
        | SE   | 0.375 | 134.142 | 117.071 |
        | S    | 0.5   | 120     | 120     |
        | SW   | 0.625 | 105.858 | 117.071 |
        | W    | 0.75  | 100     | 110     |
        | NW   | 0.875 | 105.858 | 102.929 |
        | NE   | 0.1   | 131.756 | 101.910 |
        | S    | 0     | 120     | 100     |

  Rule: Wall geometry resolves identically in the client

    Background:
      Given a board open for Alice in a new chamber

    @ROOM-10 @ROOM-10b @ROOM-10c @CORR-2 @ui
    Scenario Outline: The client draws an attached endpoint on the addressed wall
      Given a <shape> room "R" at (100, 100) sized 40 by 20
      And a corridor attached to side "<side>" of "R" at t 0.25
      Then Alice's render list places the endpoint at world (<x>, <y>)

      Examples:
        | shape    | side | x       | y       |
        | rect     | N    | 110     | 100     |
        | rect     | NE   | 140     | 105     |
        | rect     | E    | 140     | 105     |
        | rect     | SE   | 130     | 120     |
        | rect     | S    | 130     | 120     |
        | rect     | SW   | 100     | 115     |
        | rect     | W    | 100     | 115     |
        | rect     | NW   | 110     | 100     |
        | triangle | N    | 125     | 105     |
        | triangle | NE   | 125     | 105     |
        | triangle | E    | 125     | 105     |
        | triangle | SE   | 130     | 120     |
        | triangle | S    | 130     | 120     |
        | triangle | SW   | 130     | 120     |
        | triangle | W    | 105     | 115     |
        | triangle | NW   | 105     | 115     |
        | hex      | N    | 115     | 100     |
        | hex      | NE   | 132.5   | 102.5   |
        | hex      | E    | 137.5   | 112.5   |
        | hex      | SE   | 137.5   | 112.5   |
        | hex      | S    | 125     | 120     |
        | hex      | SW   | 107.5   | 117.5   |
        | hex      | W    | 102.5   | 107.5   |
        | hex      | NW   | 102.5   | 107.5   |

    @ROOM-10 @ROOM-10d @CORR-2 @mapping @ui
    Scenario Outline: The client draws an ellipse attachment at its angle
      Given an ellipse room "R" at (100, 100) sized 40 by 20
      And a corridor attached to side "<side>" of "R" at t <t>
      Then Alice's render list places the endpoint at world (<x>, <y>)

      Examples:
        | side | t     | x       | y       |
        | N    | 0     | 120     | 100     |
        | NE   | 0.125 | 134.142 | 102.929 |
        | E    | 0.25  | 140     | 110     |
        | SE   | 0.375 | 134.142 | 117.071 |
        | S    | 0.5   | 120     | 120     |
        | SW   | 0.625 | 105.858 | 117.071 |
        | W    | 0.75  | 100     | 110     |
        | NW   | 0.875 | 105.858 | 102.929 |
        | NE   | 0.1   | 131.756 | 101.910 |
        | S    | 0     | 120     | 100     |
