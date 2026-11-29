@room
Feature: Room semantics
  Rooms contain objects, and rooms and shapes are outlined by a preset shape or a polygon.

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
      Given a rect room "Hall" at (40, 40) sized 60 by 60
      And Alice turned snapping off
      And a note "Scrap" at (10, 10) sized 10 by 10 inside "Hall"
      When Alice drags "Scrap" so its center lands at (150, 120)
      Then Alice's render list has the center of "Scrap" at (150, 120)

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

    @ROOM-2 @ui
    Scenario: A center exactly on the wall counts as inside
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      And Alice turned snapping off
      And a note "Scrap" at (10, 10) sized 10 by 10
      When Alice drags "Scrap" so its center lands at (100, 150)
      Then "Scrap" is a child of "Hall" in Alice's model

    @ROOM-2 @ROOM-10f @mapping @ui
    Scenario Outline: Containment follows a polygon outline
      Given a poly room "Hall" at (40, 40) sized 100 by 100 with points (0, 0) (0.1, 0) (0.1, 0.9) (1, 0.9) (1, 1) (0, 1)
      And Alice turned snapping off
      And a note "Scrap" at (200, 150) sized 10 by 10
      When Alice drags "Scrap" so its center lands at (<x>, <y>)
      Then "Scrap" <result> a child of "Hall" in Alice's model

      Examples:
        | x   | y   | result |
        | 45  | 90  | is     |
        | 90  | 135 | is     |
        | 90  | 90  | is not |

    @ROOM-3 @ui
    Scenario: Passing over a room during a drag leaves no parent
      Given a rect room "Hall" at (40, 40) sized 60 by 60
      And a note "Scrap" at (10, 10) sized 10 by 10
      When Alice drags "Scrap" across "Hall" so its center lands at (200, 150)
      Then "Scrap" has no parent in Alice's model

    @ROOM-3 @ui
    Scenario: A note created inside a room is its child
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      When Alice places a new note with the note tool at (110, 110)
      Then the new note is a child of "Hall" in Alice's model

    @ROOM-3b @ui
    Scenario: The smallest overlapping room wins
      Given a rect room "Cavern" at (0, 0) sized 160 by 160 with z 2
      And a rect room "Closet" at (60, 60) sized 30 by 30 with z 1
      And a note "Scrap" at (200, 150) sized 10 by 10
      When Alice drags "Scrap" so its center lands at (70, 70)
      Then "Scrap" is a child of "Closet" in Alice's model

    @ROOM-3c @ui
    Scenario: An area tie goes to the topmost room
      Given a rect room "Under" at (100, 100) sized 50 by 50 with z 1
      And a rect room "Over" at (100, 100) sized 50 by 50 with z 2
      And a note "Scrap" at (200, 150) sized 10 by 10
      When Alice drags "Scrap" so its center lands at (120, 120)
      Then "Scrap" is a child of "Over" in Alice's model

    @ROOM-3d @ui
    Scenario: Dragging a child out unparents it
      Given a rect room "Hall" at (40, 40) sized 60 by 60
      And a note "Scrap" at (10, 10) sized 10 by 10 inside "Hall"
      When Alice drags "Scrap" so its center lands at (200, 150)
      Then "Scrap" has no parent in Alice's model

    @ROOM-1b @ROOM-3e @ui
    Scenario: A room dropped in a larger room stays world-parented
      Given a rect room "Cavern" at (0, 0) sized 160 by 160
      And a rect room "Hut" at (200, 120) sized 20 by 20
      When Alice drags "Hut" so its center lands at (60, 60)
      Then "Hut" has no parent in Alice's model

    @ROOM-2b @ROOM-3 @ui
    Scenario: A line drawn between objects in a room becomes its child
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      And a note "Scrap" at (10, 10) sized 20 by 20 inside "Hall"
      When Alice drags with the line tool from (120, 120) to (180, 180)
      Then the new line is a child of "Hall" in Alice's model

    @ROOM-2b @ui
    Scenario: A line reaching out of a room stays world-parented
      Given a rect room "Hall" at (40, 40) sized 60 by 60
      And a note "Scrap" at (10, 10) sized 20 by 20 inside "Hall"
      When Alice drags with the line tool from (60, 60) to (200, 150)
      Then the new line has no parent in Alice's model

    @ROOM-2b @ui
    Scenario: A line's bends play no part in its room
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      And a note "Scrap" at (10, 10) sized 20 by 20 inside "Hall"
      When Alice drags with the line tool through (120, 120), (250, 150), (300, 150), and (180, 180)
      Then the new line is a child of "Hall" in Alice's model

    @ROOM-8 @ui
    Scenario: Children draw above every room
      Given a rect room "Low" at (0, 0) sized 100 by 100 with z 1
      And a note "Child" at (5, 5) sized 10 by 10 with z 100 inside "Low"
      And a rect room "High" at (200, 0) sized 100 by 100 with z 2
      Then Alice's draw order is "Low, High, Child"

    @ROOM-8 @ui
    Scenario: A low-z child draws above a high-z room
      Given a rect room "Hall" at (0, 0) sized 100 by 100 with z 100
      And a note "Child" at (5, 5) sized 10 by 10 with z -10 inside "Hall"
      And a rect room "Beyond" at (200, 0) sized 100 by 100 with z 200
      Then Alice's draw order is "Hall, Beyond, Child"

    @ROOM-8b @ui
    Scenario: A high-z room draws below a POI
      Given a rect room "Hall" at (100, 100) sized 100 by 100 with z 1000
      And a rect POI "Gate" at (115, 115) sized 10 by 10 with z -100
      Then Alice's draw order is "Hall, Gate"

  Rule: Server handling of containment

    Background:
      Given a chamber with Alice and Bob connected

    @ROOM-1 @OPS-14 @http
    Scenario: A note cannot be the parent of an object
      Given a note "Box" at (0, 0)
      When Alice adds a note "Scrap" at (1, 1) with parent "Box"
      Then the op is rejected with status 422 and code "parent_not_container"

    @ROOM-1b @OPS-15 @http
    Scenario: A room cannot stand in a room
      Given a rect room "Hall" at (0, 0) sized 40 by 20
      When Alice adds a rect room "Hut" with parent "Hall"
      Then the op is rejected with status 422 and code "invalid_parent"

    @ROOM-1 @OBJ-15 @mapping @http
    Scenario: A POI can stand in a room
      Given a rect room "Hall" at (0, 0) sized 40 by 20
      When Alice adds a POI "Gate" at (15, 15) sized 10 by 10 with parent "Hall"
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Gate" at (15, 15) inside "Hall"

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

    @ROOM-6c @http
    Scenario: Deleting a room removes its children
      Given a rect room "Hall" at (100, 100) sized 40 by 20
      And a note "Scrap" at (5, 6) inside "Hall"
      When Alice deletes "Hall"
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has 0 objects

    @ROOM-6d @http
    Scenario: The delete event names deleted children
      Given a rect room "Hall" at (100, 100) sized 40 by 20
      And a note "Scrap" at (5, 6) inside "Hall"
      When Alice deletes "Hall"
      Then Bob's delete event for "Hall" has "Scrap" in deleted
      And Bob's op event has empty effects

    @ROOM-6c @SYNC-3 @http
    Scenario: Deleting a room with children is one op
      Given a rect room "Hall" at (100, 100) sized 40 by 20
      And a note "Scrap" at (5, 6) inside "Hall"
      And a note "Chest" at (15, 6) inside "Hall"
      When Alice deletes "Hall"
      Then Bob receives exactly 1 op

    @ROOM-6e @ROOM-3e @http
    Scenario: A nested room survives its outer room's delete
      Given a rect room "Hall" at (100, 100) sized 200 by 200
      And a rect room "Hut" at (120, 120) sized 40 by 20
      When Alice deletes "Hall"
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Hut" at (120, 120)

    @ROOM-6d @ui
    Scenario: The client removes children named by a delete
      Given a board open for Alice containing a rect room "Hall" at (100, 100) sized 40 by 20
      And a note "Scrap" at (5, 6) inside "Hall"
      When another member deletes "Hall"
      Then "Scrap" is gone from Alice's board
      And "Hall" is gone from Alice's board

    @ROOM-6c @UI-7b @ui
    Scenario: Deleting a room clears its children from the deleter's board
      Given a board open for Alice in a new chamber
      And a rect room "Hall" at (100, 100) sized 40 by 20
      And a note "Scrap" at (5, 6) inside "Hall"
      And Alice selected "Hall"
      When Alice deletes the selection
      Then "Scrap" is gone from Alice's board
      And Alice sent exactly 1 op during the gesture

    @ROOM-6c @http
    Scenario: Deleting a room removes the lines inside it
      Given a rect room "Hall" at (100, 100) sized 40 by 20
      And a line "Rope" anchored at (5, 5) from (5, 5) to (30, 15) inside "Hall"
      When Alice deletes "Hall"
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has 0 objects

    @ROOM-6c @UI-7b @ui
    Scenario: Deleting a room clears its lines from the deleter's board
      Given a board open for Alice in a new chamber
      And a rect room "Hall" at (100, 100) sized 40 by 20
      And a note "Scrap" at (5, 6) sized 10 by 10 inside "Hall"
      And a line "Rope" from "Scrap" to "Hall" inside "Hall"
      And Alice selected "Hall"
      When Alice deletes the selection
      Then "Rope" is gone from Alice's board

    @ROOM-7b @ui
    Scenario: Resizing a room from its top-left corner leaves its children in place
      Given a board open for Alice in a new chamber
      And a rect room "Hall" at (40, 40) sized 100 by 80
      And a note "Scrap" at (20, 20) sized 10 by 10 inside "Hall"
      And Alice selected "Hall"
      When Alice drags the top-left handle of "Hall" to (20, 30)
      Then Alice's render list has the center of "Scrap" at (65, 65)

    @ROOM-7b @UNDO-3 @ui
    Scenario: Undoing a room resize restores its children's coordinates
      Given a board open for Alice in a new chamber
      And a rect room "Hall" at (40, 40) sized 100 by 80
      And a note "Scrap" at (20, 20) sized 10 by 10 inside "Hall"
      And Alice selected "Hall"
      And Alice dragged the top-left handle of "Hall" to (20, 30)
      When Alice presses undo
      Then Alice's last op sent is a batch of 2 updates
      And "Scrap" is at (20, 20) in Alice's model
      And "Hall" is at (40, 40) in Alice's model

    @ROOM-7b @UI-28 @ui
    Scenario: Dragging a polygon room's vertex past its corner leaves its children in place
      Given a board open for Alice in a new chamber
      And a poly room "Hall" at (100, 100) sized 100 by 100 with points (0, 0) (1, 0) (0.5, 1)
      And a note "Scrap" at (40, 40) sized 10 by 10 inside "Hall"
      And Alice selected "Hall"
      When Alice drags the vertex of "Hall" at (100, 100) to (60, 100)
      Then Alice's render list has the center of "Scrap" at (145, 145)

    @ROOM-7b @UNDO-3 @ui
    Scenario: Undoing a polygon vertex drag restores its children's coordinates
      Given a board open for Alice in a new chamber
      And a poly room "Hall" at (100, 100) sized 100 by 100 with points (0, 0) (1, 0) (0.5, 1)
      And a note "Scrap" at (40, 40) sized 10 by 10 inside "Hall"
      And Alice selected "Hall"
      And Alice dragged the vertex of "Hall" at (100, 100) to (60, 100)
      When Alice presses undo
      Then Alice's last op sent is a batch of 2 updates
      And "Scrap" is at (40, 40) in Alice's model
      And "Hall" is at (100, 100) in Alice's model

    @ROOM-7b @UI-28b @ui
    Scenario: Dragging a polygon room's edge handle above its top leaves its children in place
      Given a board open for Alice in a new chamber
      And a poly room "Hall" at (100, 100) sized 100 by 100 with points (0, 0) (1, 0) (0.5, 1)
      And a note "Scrap" at (40, 40) sized 10 by 10 inside "Hall"
      And Alice selected "Hall"
      When Alice drags the edge handle of "Hall" at (150, 100) to (150, 60)
      Then Alice's render list has the center of "Scrap" at (145, 145)

    @ROOM-7b @UI-28c @ui
    Scenario: Removing a polygon room's leftmost vertex leaves its children in place
      Given a board open for Alice in a new chamber
      And a poly room "Hall" at (40, 40) sized 100 by 100 with points (0, 0.5) (0.2, 0) (1, 0) (1, 1) (0.2, 1)
      And a note "Scrap" at (40, 40) sized 10 by 10 inside "Hall"
      And Alice selected "Hall"
      When Alice double-clicks the vertex of "Hall" at (40, 90)
      Then Alice's render list has the center of "Scrap" at (85, 85)

    @ROOM-7 @http
    Scenario: Shrinking a room strands children without changing them
      Given a rect room "Hall" at (100, 100) sized 100 by 100
      And a note "Scrap" at (90, 90) inside "Hall"
      When Alice resizes "Hall" to 20 by 20
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Scrap" at (90, 90) inside "Hall"

  Rule: Outlines

    Background:
      Given a board open for Alice in a new chamber

    @ROOM-10b @UI-31 @poikinds @mapping @ui
    Scenario: A rect POI is drawn by its outline
      Given a POI "Altar" at (100, 100) sized 200 by 120
      Then Alice's render list outlines "Altar" through (100, 100) (300, 100) (300, 220) (100, 220)

    @ROOM-10f @UI-15 @mapping @ui
    Scenario: A polygon room is drawn through its points
      Given a poly room "Hall" at (100, 100) sized 200 by 100 with points (0, 0) (1, 0) (0.5, 1)
      Then Alice's render list outlines "Hall" through (100, 100) (300, 100) (200, 200)

    @ROOM-10f @mapping @ui
    Scenario: A resized polygon scales its outline
      Given a poly room "Hall" at (100, 100) sized 200 by 100 with points (0, 0) (1, 0) (0.5, 1)
      When another member resizes "Hall" to 100 by 50
      Then Alice's render list outlines "Hall" through (100, 100) (200, 100) (150, 150)

    @ROOM-10f @UI-31 @poikinds @mapping @ui
    Scenario: A polygon POI is drawn through its points
      Given a poly POI "Altar" at (100, 100) sized 100 by 100 with points (0, 0) (1, 0.5) (0, 1)
      Then Alice's render list outlines "Altar" through (100, 100) (200, 150) (100, 200)
