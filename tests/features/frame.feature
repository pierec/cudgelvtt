@frame
Feature: Frames
  A frame is a labelled border that groups rooms and objects, so a region of the map moves as one.

  Rule: Server handling of frames

    Background:
      Given a chamber with Alice and Bob connected

    @OBJ-18 @mapping @http
    Scenario: A frame carries its border style and label
      When Alice adds a frame "Keep" at (100, 100) sized 200 by 150
      Then Bob receives "Keep" with props "weight, dash, color, label"

    @FRAME-1 @mapping @http
    Scenario Outline: Each kind but a frame can stand in a frame
      Given a frame "Keep" at (100, 100) sized 200 by 150
      When Alice adds a valid <kind> "Thing" with parent "Keep"
      Then Bob receives "Thing" of kind "<kind>"

      Examples:
        | kind  |
        | room  |
        | note  |
        | poi   |
        | line  |
        | image |

    @FRAME-1 @OPS-15 @mapping @http
    Scenario Outline: A frame cannot have a parent
      Given a <parent kind> "Outer" at (0, 0) sized 300 by 300
      When Alice adds a valid frame "Inner" with parent "Outer"
      Then the op is rejected with status 422 and code "invalid_parent"

      Examples:
        | parent kind |
        | rect room   |
        | frame       |

    @OPS-14 @http
    Scenario: A deleted frame cannot take a child
      Given a frame "Keep" at (100, 100) sized 200 by 150
      And Alice deleted "Keep"
      When Alice adds a note "Scrap" at (1, 1) with parent "Keep"
      Then the op is rejected with status 422 and code "parent_not_container"

    @FRAME-7 @http
    Scenario: Deleting a frame releases its children where they stand
      Given a frame "Keep" at (100, 100) sized 200 by 150
      And a note "Scrap" at (10, 20) inside "Keep"
      When Alice deletes "Keep"
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Scrap" at (110, 120) with no parent

    @FRAME-7 @http
    Scenario: A room keeps its children when its frame is deleted
      Given a frame "Keep" at (100, 100) sized 200 by 150
      And a rect room "Hall" at (20, 20) sized 60 by 40 inside "Keep"
      And a note "Scrap" at (5, 6) inside "Hall"
      When Alice deletes "Keep"
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Scrap" at (5, 6) inside "Hall"

    @FRAME-7b @SYNC-3 @http
    Scenario: A frame delete carries each release as an effect
      Given a frame "Keep" at (100, 100) sized 200 by 150
      And a rect room "Hall" at (20, 20) sized 60 by 40 inside "Keep"
      When Alice deletes "Keep"
      Then Bob's delete event for "Keep" has an effect releasing "Hall" to the world at (120, 120)

    @FRAME-7b @SYNC-11b @http
    Scenario: A frame deleted in a batch carries its releases on that delete
      Given a frame "Keep" at (100, 100) sized 200 by 150
      And a note "Scrap" at (10, 20) inside "Keep"
      And a note "Stool" at (400, 400)
      When Alice sends a batch deleting "Keep" and "Stool"
      Then the delete of "Keep" in Bob's op event unparents "Scrap" to (110, 120)

    @FRAME-7 @OPS-12 @http
    Scenario: A frame deleted with one of its children releases the others
      Given a frame "Keep" at (100, 100) sized 200 by 150
      And a note "Scrap" at (10, 20) inside "Keep"
      And a note "Chest" at (40, 20) inside "Keep"
      When Alice sends a batch deleting "Scrap" and "Keep"
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Chest" at (140, 120) with no parent

    @OBJ-2b @LINE-4 @mapping @http
    Scenario: A freed line end lands at an object's world center two levels deep
      Given a frame "Keep" at (100, 100) sized 200 by 150
      And a rect room "Hall" at (10, 10) sized 40 by 40 inside "Keep"
      And a note "Scrap" at (5, 5) sized 10 by 10 inside "Hall"
      And a line "Rope" from (0, 0) to "Scrap"
      When Alice deletes "Scrap"
      Then Bob's delete event for "Scrap" has an effect on "Rope" whose last end is Free at dx 120 and dy 120

    @FRAME-6 @http
    Scenario: Shrinking a frame keeps its children
      Given a frame "Keep" at (100, 100) sized 100 by 100
      And a note "Scrap" at (90, 90) inside "Keep"
      When Alice resizes "Keep" to 20 by 20
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Scrap" at (90, 90) inside "Keep"

  Rule: Drawing and selecting frames

    Background:
      Given a board open for Alice in a new chamber

    @OBJ-2b @ui
    Scenario: A note in a framed room is drawn two levels deep
      Given a frame "Keep" at (20, 20) sized 200 by 140
      And a rect room "Hall" at (20, 20) sized 60 by 40 inside "Keep"
      And a note "Scrap" at (10, 10) sized 10 by 10 inside "Hall"
      Then Alice's render list has the center of "Scrap" at (55, 55)

    @FRAME-8 @ROOM-8b @ui
    Scenario: A frame is drawn above every room
      Given a frame "Keep" at (20, 20) sized 160 by 120 with z 1
      And a rect room "Hall" at (200, 20) sized 60 by 40 with z 50
      Then Alice's draw order is "Hall, Keep"

    @FRAME-8 @OBJ-4d @ui
    Scenario: A frame brought to the front draws above a note
      Given a frame "Keep" at (20, 20) sized 160 by 120 with z 1
      And a note "Scrap" at (40, 40) sized 20 by 20 with z 5
      And Alice selected "Keep"
      When Alice clicks front in the popover
      Then Alice's draw order is "Scrap, Keep"

    @FRAME-9 @ui
    Scenario: A frame's label sits on its top edge near its left end
      Given a frame "Keep" at (20, 20) sized 200 by 140 labelled "Lower Abbey"
      Then Alice's render list labels "Keep" with "Lower Abbey" on its top edge near its left end

    @FRAME-9 @UI-93b @ui
    Scenario: A frame's later label lines hang inside its top edge
      Given a frame "Keep" at (20, 20) sized 200 by 140
      And "Keep" is labelled with:
        """
        ## Act II
        ---
        the descent
        """
      Then Alice's render list hangs the later label lines of "Keep" inside its top edge

    @FRAME-11 @UI-93e @ui
    Scenario: A click on a later frame label line selects the frame
      Given a rect room "Hall" at (20, 20) sized 200 by 140 with z 1
      And a frame "Keep" at (20, 20) sized 200 by 140 with z 10
      And "Keep" is labelled with:
        """
        ## Act II
        ---
        the descent
        """
      When Alice clicks the later label line of "Keep"
      Then the selection is "Keep"

    @UI-30 @OBJ-17 @ui
    Scenario: Dragging a selected frame's label moves only the label
      Given a frame "Keep" at (20, 20) sized 200 by 140 labelled "Lower Abbey"
      And Alice selected "Keep"
      When Alice drags the label of "Keep" by (10, 5)
      Then "Keep" has label offset (10, 5) in Alice's model
      And "Keep" is at (20, 20) in Alice's model

    @FRAME-11 @ui
    Scenario: A frame's border wins a click over the room beneath it
      Given a frame "Keep" at (20, 20) sized 200 by 140
      And a rect room "Hall" at (40, 140) sized 60 by 40
      When Alice clicks (70, 160) with the select tool
      Then the selection is "Keep"

    @FRAME-11 @ui
    Scenario: A click on a frame's label selects the frame
      Given a frame "Keep" at (20, 20) sized 200 by 140 labelled "Lower Abbey"
      When Alice clicks the label of "Keep"
      Then the selection is "Keep"

    @UI-37b @FRAME-11 @ui
    Scenario: Dragging an unselected frame by its border moves it
      Given a frame "Keep" at (20, 20) sized 160 by 120
      When Alice drags "Keep" by (30, 20)
      Then "Keep" is at (50, 40) in Alice's model

    @FRAME-5 @ui
    Scenario: Moving a frame carries its rooms' children
      Given a frame "Keep" at (20, 20) sized 200 by 140
      And a rect room "Hall" at (20, 20) sized 60 by 40 inside "Keep"
      And a note "Scrap" at (10, 10) sized 10 by 10 inside "Hall"
      When Alice drags "Keep" by (30, 20)
      Then Alice's render list has the center of "Scrap" at (85, 75)
      And "Scrap" is at (10, 10) in Alice's model

    @FRAME-14 @ui
    Scenario: A selected frame's popover offers its border style and label
      Given a frame "Keep" at (20, 20) sized 160 by 120
      When Alice selects "Keep"
      Then the popover shows only "weight, dash, color, square scale, hex scale, label, front, back, delete"

    @FRAME-14b @ui
    Scenario: Picking a dash for a frame sends one update
      Given a frame "Keep" at (20, 20) sized 160 by 120
      And Alice selected "Keep"
      When Alice picks dash "dotted" in the popover
      Then "Keep" has dash "dotted" in Alice's model
      And Alice sent exactly 1 op during the gesture

    @UI-22e @UI-47e @ui
    Scenario: A frame's swatch row holds the line inks
      Given a frame "Keep" at (20, 20) sized 160 by 120
      When Alice selects "Keep"
      Then Alice's swatches are the line inks

    @UI-61 @ui
    Scenario: The popover names a selected frame
      Given a frame "Keep" at (20, 20) sized 160 by 120
      When Alice selects "Keep"
      Then the popover is titled "selected frame"

    @UI-85 @ui
    Scenario: The popover names a frame's layer as atop
      Given a frame "Keep" at (20, 20) sized 160 by 120
      When Alice selects "Keep"
      Then the popover names the layer "atop"

    @FRAME-16 @ui
    Scenario: An unconfirmed frame delete marks only the frame as deleting
      Given a frame "Keep" at (20, 20) sized 160 by 120
      And a note "Scrap" at (20, 20) sized 10 by 10 inside "Keep"
      And Alice selected "Keep"
      And Alice's event stream is paused
      When Alice deletes the selection
      Then Alice's board marks "Keep" as deleting
      And Alice's board does not mark "Scrap"

    @FRAME-7 @UI-7b @ui
    Scenario: Deleting a selected frame leaves its children on the board
      Given a frame "Keep" at (20, 20) sized 160 by 120
      And a note "Scrap" at (20, 20) sized 10 by 10 inside "Keep"
      And Alice selected "Keep"
      When Alice deletes the selection
      Then "Scrap" has no parent in Alice's model
      And "Scrap" is at (40, 40) in Alice's model

  Rule: Containment

    Background:
      Given a board open for Alice in a new chamber

    @FRAME-3 @ui
    Scenario: A room dropped in a frame becomes its child
      Given a frame "Keep" at (20, 20) sized 160 by 120
      And a rect room "Hut" at (200, 20) sized 40 by 30
      When Alice drags "Hut" so its center lands at (100, 80)
      Then "Hut" is a child of "Keep" in Alice's model

    @FRAME-3 @ROOM-3d @ui
    Scenario: A room dragged out of every frame becomes world-parented
      Given a frame "Keep" at (20, 20) sized 160 by 120
      And a rect room "Hut" at (20, 20) sized 40 by 30 inside "Keep"
      When Alice drags "Hut" so its center lands at (220, 160)
      Then "Hut" has no parent in Alice's model

    @FRAME-2 @ui
    Scenario: A room straddling a frame's edge belongs where its center lies
      Given a frame "Keep" at (20, 20) sized 160 by 120
      And a rect room "Hut" at (200, 20) sized 60 by 40
      When Alice drags "Hut" so its center lands at (170, 80)
      Then "Hut" is a child of "Keep" in Alice's model

    @FRAME-3b @ui
    Scenario: A note dropped in a frame outside every room joins the frame
      Given a frame "Keep" at (20, 20) sized 160 by 120
      And a note "Scrap" at (200, 20) sized 10 by 10
      When Alice drags "Scrap" so its center lands at (100, 80)
      Then "Scrap" is a child of "Keep" in Alice's model

    @FRAME-3b @ROOM-3b @ui
    Scenario: A note dropped in a framed room joins the room
      Given a frame "Keep" at (20, 20) sized 160 by 120
      And a rect room "Hall" at (20, 20) sized 80 by 60 inside "Keep"
      And a note "Scrap" at (200, 20) sized 10 by 10
      When Alice drags "Scrap" so its center lands at (80, 70)
      Then "Scrap" is a child of "Hall" in Alice's model

    @FRAME-3b @ui
    Scenario: The smaller of two overlapping frames takes a dropped note
      Given a frame "Wide" at (10, 10) sized 220 by 160 with z 10
      And a frame "Keep" at (40, 40) sized 80 by 60 with z 1
      And a note "Scrap" at (250, 20) sized 10 by 10
      When Alice drags "Scrap" so its center lands at (80, 70)
      Then "Scrap" is a child of "Keep" in Alice's model

    @ROOM-3e @FRAME-3 @ui
    Scenario: A room dropped in a larger framed room joins the frame
      Given a frame "Keep" at (20, 20) sized 200 by 140
      And a rect room "Cavern" at (20, 20) sized 120 by 100 inside "Keep"
      And a rect room "Hut" at (240, 20) sized 20 by 20
      When Alice drags "Hut" so its center lands at (90, 90)
      Then "Hut" is a child of "Keep" in Alice's model

    @FRAME-2 @ROOM-2b @ui
    Scenario: A line drawn inside a frame becomes its child
      Given a frame "Keep" at (20, 20) sized 200 by 140
      When Alice drags with the line tool from (60, 60) to (140, 120)
      Then the new line is a child of "Keep" in Alice's model

    @FRAME-3c @ui
    Scenario: A frame dropped inside a larger frame stays world-parented
      Given a frame "Wide" at (10, 10) sized 220 by 160
      And a frame "Keep" at (240, 20) sized 40 by 30
      When Alice drags "Keep" so its center lands at (100, 90)
      Then "Keep" has no parent in Alice's model

    @ROOM-7b @FRAME-6 @ui
    Scenario: Resizing a frame from its top-left corner leaves its children in place
      Given a frame "Keep" at (40, 40) sized 160 by 100
      And a note "Scrap" at (20, 20) sized 10 by 10 inside "Keep"
      And Alice selected "Keep"
      When Alice drags the top-left handle of "Keep" to (20, 30)
      Then Alice's render list has the center of "Scrap" at (65, 65)

    @ROOM-7b @UNDO-3 @ui
    Scenario: Undoing a frame resize restores its children's coordinates
      Given a frame "Keep" at (40, 40) sized 160 by 100
      And a note "Scrap" at (20, 20) sized 10 by 10 inside "Keep"
      And Alice selected "Keep"
      And Alice dragged the top-left handle of "Keep" to (20, 30)
      When Alice presses undo
      Then Alice sent exactly 1 op during the gesture
      And "Scrap" is at (20, 20) in Alice's model
      And "Keep" is at (40, 40) in Alice's model

    @UI-37e @FRAME-5 @ui
    Scenario: A moved frame's grandchild gets no patch of its own
      Given a frame "Keep" at (20, 20) sized 200 by 140
      And a rect room "Hall" at (20, 20) sized 60 by 40 inside "Keep"
      And a note "Scrap" at (10, 10) sized 10 by 10 inside "Hall"
      And Alice selected "Keep, Scrap"
      When Alice drags "Keep" by (30, 20)
      Then Alice sent exactly 1 op during the gesture

    @UI-34i @ui
    Scenario: A pasted frame brings its rooms and their children
      Given a frame "Keep" at (20, 20) sized 100 by 80
      And a rect room "Hall" at (10, 10) sized 40 by 30 inside "Keep"
      And a note "Scrap" at (5, 5) sized 10 by 10 inside "Hall"
      And Alice selected "Keep"
      And Alice pressed Ctrl+C
      When Alice presses Ctrl+V with the pointer at (200, 110)
      Then the new room is a child of the new frame in Alice's model
      And the new note is a child of the new room in Alice's model
      And the new note is at (5, 5) in Alice's model

    @UI-34p @ui
    Scenario: A frame's room selected with the frame is pasted once
      Given a frame "Keep" at (20, 20) sized 100 by 80
      And a rect room "Hall" at (10, 10) sized 40 by 30 inside "Keep"
      And Alice selected "Keep, Hall"
      And Alice pressed Ctrl+C
      When Alice presses Ctrl+V with the pointer at (200, 110)
      Then Alice's model holds 4 objects

    @FRAME-4c @ui
    Scenario: A pasted frame adopts nothing
      Given a frame "Keep" at (20, 20) sized 60 by 40
      And a note "Scrap" at (195, 105) sized 10 by 10
      And Alice selected "Keep"
      And Alice pressed Ctrl+C
      When Alice presses Ctrl+V with the pointer at (200, 110)
      Then "Scrap" has no parent in Alice's model

    @UI-48 @ui
    Scenario: A duplicated frame carries its children
      Given a frame "Keep" at (20, 20) sized 100 by 80
      And a note "Scrap" at (10, 10) sized 10 by 10 inside "Keep"
      And Alice selected "Keep"
      When Alice presses Ctrl+D
      Then the new note is a child of the new frame in Alice's model
      And the new note is at (10, 10) in Alice's model

  Rule: Drawing frames with the frame tool

    Background:
      Given a board open for Alice in a new chamber

    @FRAME-15 @ui
    Scenario: Dragging with the frame tool draws a frame
      When Alice drags a box with the frame tool from (40, 40) to (200, 140)
      Then the new frame is at (40, 40) sized 160 by 100 in Alice's model

    @FRAME-10 @ui
    Scenario: A drawn frame takes the default border
      When Alice drags a box with the frame tool from (40, 40) to (200, 140)
      Then the new frame has weight "fine", dash "dashed", color "#4a4036" and an empty label in Alice's model

    @UI-24e @FRAME-15 @ui
    Scenario: A click with the frame tool adds nothing
      When Alice clicks (100, 100) with the frame tool
      Then Alice sent no op during the gesture

    @UI-33c @FRAME-15 @ui
    Scenario: A frame drawn after picking a weight takes that weight
      Given Alice selected the frame tool
      And Alice picked weight "bold" in the popover
      When Alice drags a box with the frame tool from (40, 40) to (200, 140)
      Then the new frame has weight "bold" in Alice's model

    @FRAME-4 @ui
    Scenario: Drawing a frame adopts the rooms and objects inside it
      Given a rect room "Hall" at (60, 60) sized 40 by 30
      And a note "Scrap" at (150, 100) sized 10 by 10
      When Alice drags a box with the frame tool from (40, 40) to (200, 140)
      Then "Hall" is a child of the new frame in Alice's model
      And "Scrap" is a child of the new frame in Alice's model
      And Alice's render list has the center of "Scrap" at (155, 105)

    @FRAME-4 @SYNC-12 @ui
    Scenario: Drawing a frame sends its add and adoptions as one batch
      Given a rect room "Hall" at (60, 60) sized 40 by 30
      And a note "Scrap" at (150, 100) sized 10 by 10
      When Alice drags a box with the frame tool from (40, 40) to (200, 140)
      Then Alice sent exactly 1 op during the gesture
      And Alice's last op sent is a batch adding a frame then updating "Hall" and "Scrap"

    @FRAME-4b @ui
    Scenario: Drawing a frame leaves a room's children in their room
      Given a rect room "Hall" at (60, 60) sized 60 by 50
      And a note "Scrap" at (10, 10) sized 10 by 10 inside "Hall"
      When Alice drags a box with the frame tool from (40, 40) to (200, 140)
      Then "Scrap" is a child of "Hall" in Alice's model

    @FRAME-4b @ui
    Scenario: Drawing a frame leaves another frame's children
      Given a frame "Keep" at (20, 20) sized 220 by 150
      And a note "Scrap" at (130, 80) sized 10 by 10 inside "Keep"
      When Alice drags a box with the frame tool from (120, 80) to (200, 140)
      Then "Scrap" is a child of "Keep" in Alice's model

    @UNDO-6 @FRAME-4 @ui
    Scenario: Undoing a drawn frame returns its adopted objects to the world
      Given a note "Scrap" at (150, 100) sized 10 by 10
      And Alice dragged a box with the frame tool from (40, 40) to (200, 140)
      When Alice presses undo
      Then "Scrap" has no parent in Alice's model
      And "Scrap" is at (150, 100) in Alice's model

    @UNDO-14 @FRAME-4 @ui
    Scenario: A drawn frame cannot be undone once another member moves an adopted object
      Given a note "Scrap" at (150, 100) sized 10 by 10
      And Alice dragged a box with the frame tool from (40, 40) to (200, 140)
      When another member moves "Scrap" to (20, 20)
      And Alice presses undo
      Then Alice has 1 notice
      And Alice's render list includes the new frame

    @FRAME-11b @ui
    Scenario: A click in a frame's empty interior selects the frame
      Given a frame "Keep" at (20, 20) sized 200 by 140
      When Alice clicks (60, 120) with the select tool
      Then the selection is "Keep"

    @FRAME-11b @UI-7c @ui
    Scenario: A room inside a frame wins a click over the frame
      Given a frame "Keep" at (20, 20) sized 200 by 140
      And a rect room "Hall" at (20, 20) sized 60 by 40 inside "Keep"
      When Alice clicks (70, 60) with the select tool
      Then the selection is "Hall"

    @FRAME-11b @ui
    Scenario: The smallest frame holding a point takes the click
      Given a frame "Wide" at (10, 10) sized 220 by 160 with z 10
      And a frame "Keep" at (40, 40) sized 80 by 60 with z 1
      When Alice clicks (80, 70) with the select tool
      Then the selection is "Keep"

    @FRAME-11b @UI-7d @ui
    Scenario: Shift-click in a selected frame's interior removes it from the selection
      Given a frame "Keep" at (20, 20) sized 200 by 140
      And a note "Scrap" at (240, 20) sized 10 by 10
      And Alice selected "Keep, Scrap"
      When Alice shift-clicks (60, 120) with the select tool
      Then the selection is "Scrap"

    @UI-36 @FRAME-11b @ui
    Scenario: A drag in an unselected frame's interior selects by box
      Given a frame "Keep" at (20, 20) sized 200 by 140
      And a note "A" at (60, 60) sized 10 by 10
      And a note "B" at (100, 60) sized 10 by 10
      When Alice drags from (50, 50) to (140, 100)
      Then the selection is "A, B"
      And "Keep" is at (20, 20) in Alice's model

    @FRAME-13 @ui
    Scenario: A drag in a selected frame's interior moves the selection
      Given a frame "Keep" at (20, 20) sized 200 by 140
      And Alice selected "Keep"
      When Alice drags from (60, 120) to (90, 140)
      Then "Keep" is at (50, 40) in Alice's model

    @FRAME-13 @ui
    Scenario: A drag in a small frame within a selected frame moves the selected one
      Given a frame "Wide" at (10, 10) sized 220 by 160
      And a frame "Keep" at (40, 40) sized 80 by 60
      And Alice selected "Wide"
      When Alice drags from (80, 70) to (100, 90)
      Then "Wide" is at (30, 30) in Alice's model
      And "Keep" is at (40, 40) in Alice's model

    @FRAME-12 @ui
    Scenario: The note tool places a note in a frame's interior
      Given a frame "Keep" at (20, 20) sized 200 by 140
      When Alice places a new note with the note tool at (100, 80)
      Then the new note is a child of "Keep" in Alice's model
