@undo
Feature: Undo and redo
  Each tab can undo its own actions. Undo asks the server to revert the op that made the step.

  Background:
    Given a board open for Alice in a new chamber

  @UNDO-1 @ui
  Scenario: A reload empties the history
    Given Alice placed a note "Scrap"
    When Alice reloads the page
    Then Alice's undo depth is 0

  @UNDO-1 @ui
  Scenario: A second tab has its own history
    Given a second tab open for Alice in the same session
    And Alice placed a note "Scrap"
    When Alice presses undo in the second tab
    Then "Scrap" remains on Alice's board

  @UNDO-2 @ui
  Scenario: An echoed op enters the history
    When Alice places a note "Scrap"
    Then Alice's undo depth is 1

  @UNDO-2 @ui
  Scenario: A rejected op stays out of the history
    Given the server will reject Alice's next op
    When Alice places a note "Scrap"
    Then Alice's undo depth is 0

  @UNDO-3 @ui
  Scenario: A bulk delete is one undo step
    Given a note "A" at (10, 10)
    And a note "B" at (50, 10)
    And Alice selected "A, B"
    When Alice deletes the selection
    And Alice presses undo
    Then "A" remains on Alice's board
    And "B" remains on Alice's board
    And Alice's undo depth is 0

  @UNDO-7d @ui
  Scenario: A bulk delete of a room with its child restores the child inside
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And a note "Scrap" at (5, 6) inside "Hall"
    And Alice selected "Hall, Scrap"
    When Alice deletes the selection
    And Alice presses undo
    Then "Scrap" is a child of "Hall" in Alice's model

  @UNDO-4 @ui
  Scenario: Undo sends a revert of the step's op
    Given Alice placed a note "Scrap"
    When Alice presses undo
    Then Alice's last op sent is a revert of the op that placed "Scrap"
    And that op has a new op id

  @UNDO-4 @ui
  Scenario: Redo sends a revert of the undo
    Given Alice placed a note "Scrap"
    And Alice pressed undo
    When Alice presses redo
    Then Alice's last op sent is a revert of the undo
    And that op has a new op id

  @UNDO-4 @ui
  Scenario: Undo after a redo sends a revert of the redo
    Given Alice placed a note "Scrap"
    And Alice pressed undo
    And Alice pressed redo
    When Alice presses undo
    Then Alice's last op sent is a revert of the redo
    And that op has a new op id

  @UNDO-5 @ui
  Scenario: Undoing an add removes the object
    Given Alice placed a note "Scrap"
    When Alice presses undo
    Then "Scrap" is gone from Alice's board

  @UNDO-6 @ui
  Scenario: Undoing a move restores the position
    Given a note "Scrap" at (40, 40)
    And Alice dragged "Scrap" to (150, 120)
    When Alice presses undo
    Then "Scrap" is at (40, 40) in Alice's model

  @UNDO-14 @ui
  Scenario: A later edit by someone else blocks the undo
    Given a board open for Bob in the same chamber
    And a note "Scrap" at (40, 40)
    And Alice dragged "Scrap" to (150, 120)
    And Bob dragged "Scrap" to (200, 150)
    When Alice presses undo
    Then Alice has 1 notice
    And "Scrap" is at (200, 150) in Alice's model
    And Alice's undo depth is 0

  @UNDO-7 @ui
  Scenario: Undoing a delete restores the object
    Given a note "Scrap" at (40, 40) with z 7 and text "hello"
    And Alice deleted "Scrap"
    When Alice presses undo
    Then "Scrap" is at (40, 40) in Alice's model
    And "Scrap" has z 7 in Alice's model
    And "Scrap" has text "hello" in Alice's model

  @UNDO-7 @PER-5b @ui
  Scenario: Undoing an image delete restores the picture
    Given an image "Map" on the board
    And Alice deleted "Map"
    When Alice presses undo
    Then the image "Map" loads successfully

  @UNDO-7 @SYNC-9d @ui
  Scenario: Undoing a delete of more than a mebibyte restores every note
    Given 12 notes with 100000 characters of text each
    And Alice selected every note
    And Alice deleted the selection
    When Alice presses undo
    Then every note is back in Alice's model with its text

  @UNDO-7d @ui
  Scenario: Undoing a room delete restores its children
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And a note "Scrap" at (5, 6) inside "Hall"
    And Alice deleted "Hall"
    When Alice presses undo
    Then "Scrap" is a child of "Hall" in Alice's model
    And "Scrap" is at (5, 6) in Alice's model

  @UNDO-7d @ui
  Scenario: Undoing a room delete restores a line between its children
    Given the line "Rope" sorts before the note "Scrap" by id
    And a rect room "Hall" at (100, 100) sized 60 by 20
    And a note "Scrap" at (5, 6) sized 10 by 10 inside "Hall"
    And a note "Stool" at (40, 6) sized 10 by 10 inside "Hall"
    And a line "Rope" from "Scrap" to "Stool" inside "Hall"
    And Alice deleted "Hall"
    When Alice presses undo
    Then the first end of "Rope" is attached to "Scrap" in Alice's model
    And the last end of "Rope" is attached to "Stool" in Alice's model

  @UNDO-7d @UNDO-7c @mapping @ui
  Scenario: Undoing a room delete restores a child's freed line
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And a note "Scrap" at (5, 6) sized 10 by 10 inside "Hall"
    And a line "Rope" from (300, 300) to "Scrap"
    And Alice selected "Hall"
    When Alice deletes the selection
    Then the last end of "Rope" is Free in Alice's model
    When Alice presses undo
    Then the last end of "Rope" is attached to "Scrap" in Alice's model

  @UNDO-7e @ui
  Scenario: Undoing a frame delete returns its children to it
    Given a frame "Keep" at (100, 100) sized 100 by 80
    And a note "Scrap" at (5, 6) inside "Keep"
    And Alice deleted "Keep"
    When Alice presses undo
    Then "Scrap" is a child of "Keep" in Alice's model
    And "Scrap" is at (5, 6) in Alice's model

  @UNDO-14 @ROOM-6c @ui
  Scenario: A re-added child blocks the room delete undo
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And a note "Scrap" at (5, 6) inside "Hall"
    And Alice deleted "Hall"
    And another member re-added "Scrap" at (400, 400)
    When Alice presses undo
    Then Alice has 1 notice
    And "Hall" is gone from Alice's board
    And "Scrap" is at (400, 400) in Alice's model

  @UNDO-7c @mapping @ui
  Scenario: Undoing a room delete re-attaches lines
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And a line "Rope" from (300, 300) to "Hall"
    And Alice deleted "Hall"
    When Alice presses undo
    Then the last end of "Rope" is attached to "Hall" in Alice's model

  @UNDO-7c @mapping @ui
  Scenario: Undoing a POI delete re-attaches lines
    Given a POI "Gate" at (150, 120) sized 10 by 10
    And a line "Rope" from (200, 160) to "Gate"
    And Alice deleted "Gate"
    When Alice presses undo
    Then the last end of "Rope" is attached to "Gate" in Alice's model

  @UNDO-7c @ui
  Scenario: Undoing a delete that freed long-labelled lines re-attaches them
    Given a POI "Gate" at (150, 120) sized 10 by 10
    And a line "Rope" from (200, 160) to "Gate" with a 150000-character label
    And a line "Cord" from (100, 160) to "Gate" with a 150000-character label
    And Alice deleted "Gate"
    When Alice presses undo
    Then the last end of "Rope" is attached to "Gate" in Alice's model
    And the last end of "Cord" is attached to "Gate" in Alice's model

  @UNDO-14 @mapping @ui
  Scenario: A move of a freed line end blocks the delete undo
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And a line "Rope" from (300, 300) to "Hall"
    And Alice deleted "Hall"
    And another member moved the last end of "Rope" to (400, 400)
    When Alice presses undo
    Then Alice has 1 notice
    And "Hall" is gone from Alice's board
    And the last end of "Rope" is Free in Alice's model

  @UNDO-8 @ui
  Scenario: Redo re-applies an undone move
    Given a note "Scrap" at (40, 40)
    And Alice dragged "Scrap" to (150, 120)
    And Alice pressed undo
    When Alice presses redo
    Then "Scrap" is at (150, 120) in Alice's model

  @UNDO-8 @ROOM-6c @ui
  Scenario: Redo deletes the restored children
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And a note "Scrap" at (5, 6) inside "Hall"
    And Alice deleted "Hall"
    And Alice pressed undo
    When Alice presses redo
    Then "Scrap" is gone from Alice's board
    And "Hall" is gone from Alice's board

  @UNDO-8b @ui
  Scenario: A new action empties the redo list
    Given Alice placed a note "Scrap"
    And Alice pressed undo
    When Alice places a note "Other"
    Then Alice's redo depth is 0

  @UNDO-9 @ui
  Scenario: History keeps the latest 100 steps
    When Alice makes 101 separate edits
    Then Alice's undo depth is 100

  @UNDO-14 @ui
  Scenario: A step on an object someone else deleted is discarded
    Given Alice placed a note "Scrap"
    And another member deleted "Scrap"
    When Alice presses undo
    Then Alice has 1 notice
    And Alice's undo depth is 0

  @UNDO-14b @ui
  Scenario: A later edit by someone else blocks the redo
    Given a board open for Bob in the same chamber
    And a note "Scrap" at (40, 40)
    And Alice dragged "Scrap" to (150, 120)
    And Alice pressed undo
    And Bob dragged "Scrap" to (200, 150)
    When Alice presses redo
    Then Alice has 1 notice
    And "Scrap" is at (200, 150) in Alice's model
    And Alice's redo depth is 0

  @UNDO-17 @ui
  Scenario: An undo blocked by an edit becomes possible once that edit is undone
    Given a board open for Bob in the same chamber
    And a note "Scrap" at (40, 40)
    And Alice dragged "Scrap" to (150, 120)
    And Bob dragged "Scrap" to (200, 150)
    And Bob pressed undo
    When Alice presses undo
    Then "Scrap" is at (40, 40) in Alice's model
    And Alice has no notices

  @UNDO-14c @ui
  Scenario: An edit by someone else to another object leaves the step undoable
    Given a board open for Bob in the same chamber
    And a note "Scrap" at (40, 40)
    And a note "Other" at (100, 40)
    And Alice dragged "Scrap" to (150, 120)
    And Bob dragged "Other" to (200, 150)
    When Alice presses undo
    Then "Scrap" is at (40, 40) in Alice's model
    And Alice has no notices

  @UNDO-11 @ui
  Scenario: A rejected undo is discarded with a notice
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And a note "Scrap" at (5, 6) inside "Hall"
    And Alice dragged "Scrap" out of "Hall"
    And another member deleted "Hall"
    When Alice presses undo
    Then Alice's undo depth is 0
    And Alice has 1 notice

  @UNDO-12 @ui
  Scenario: Renaming the chamber is not undoable
    When Alice renames the chamber to "Other" in the top bar
    Then Alice's undo depth is 0

  @UNDO-13 @ui
  Scenario: The keyboard shortcut undoes
    Given Alice placed a note "Scrap"
    When Alice presses Ctrl+Z
    Then "Scrap" is gone from Alice's board

  @UNDO-13 @ui
  Scenario: The keyboard shortcut redoes
    Given Alice placed a note "Scrap"
    And Alice pressed undo
    When Alice presses Ctrl+Shift+Z
    Then "Scrap" remains on Alice's board

  @UNDO-13b @ui
  Scenario: Ctrl+Z during note editing leaves the history alone
    Given Alice placed a note "Scrap"
    When Alice opens "Scrap" for editing
    And Alice types " more"
    And Alice presses Ctrl+Z
    Then "Scrap" remains on Alice's board
    And Alice's undo depth is 1

  @UNDO-6 @ui
  Scenario: Undoing a group move returns every object
    Given a note "A" at (10, 10)
    And a note "B" at (150, 10)
    And Alice selected "A, B"
    And Alice dragged the selection by (0, 120)
    When Alice presses undo
    Then "B" is at (150, 10) in Alice's model

  @UNDO-8 @ui
  Scenario: Redo re-applies a group move
    Given a note "A" at (10, 10)
    And a note "B" at (150, 10)
    And Alice selected "A, B"
    And Alice dragged the selection by (0, 120)
    And Alice pressed undo
    When Alice presses redo
    Then "B" is at (150, 130) in Alice's model

  @UNDO-14 @ui
  Scenario: A group move by someone else blocks the undo
    Given a board open for Bob in the same chamber
    And a note "Scrap" at (40, 40)
    And a note "Other" at (150, 40)
    And Alice dragged "Scrap" to (100, 60)
    And Bob selected "Other, Scrap"
    And Bob dragged the selection by (0, 90)
    When Alice presses undo
    Then Alice has 1 notice
  @UNDO-16 @SYNC-16e @ui
  Scenario: A cancelled action leaves no undo step
    Given a note "Scrap" at (40, 40)
    And Alice's op requests are held
    When Alice drags "Scrap" to (100, 120)
    And Alice clicks (250, 100) with the POI tool
    And Alice deletes the selection
    And Alice's held ops go through
    Then Alice sent exactly 1 op during the gesture
    And Alice's undo depth is 1

  @UNDO-19 @ui
  Scenario: Undo during an unanswered edit does nothing
    Given a note "Scrap" at (40, 40)
    And Alice dragged "Scrap" to (100, 80)
    And Alice's op requests are held
    When Alice drags "Scrap" to (150, 120)
    And Alice requests undo
    And Alice's held ops go through
    Then Alice sent exactly 1 op during the gesture
    And "Scrap" is at (150, 120) in Alice's model
    And Alice's undo depth is 2

  @UNDO-21 @ui
  Scenario: Undo waits for a pending image
    Given Alice placed a note "Scrap"
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    When Alice requests undo
    Then Alice sent no op during the gesture
    And Alice's undo depth is 1
    And Alice has no notices

  @UNDO-20 @ui
  Scenario: Undo after a resync reverts the step
    Given Alice placed a note "Scrap"
    And Alice's connection was lost
    And the connection returned
    When Alice presses undo
    Then "Scrap" is gone from Alice's board

  @UNDO-2 @ui
  Scenario: An action whose echo a reconnect lost becomes a step
    Given Alice placed a note "Old"
    And Alice's event stream is paused
    And Alice placed a note "Scrap", which the server applied
    And Alice's connection was lost
    And the connection returned
    When Alice presses undo
    Then "Scrap" is gone from Alice's board
    And "Old" remains on Alice's board

  @UNDO-8 @UNDO-20 @ui
  Scenario: An undo whose echo a reconnect lost can be redone
    Given Alice placed a note "Scrap"
    And Alice's event stream is paused
    And Alice pressed undo, which the server applied
    And Alice's connection was lost
    And the connection returned
    When Alice requests redo
    Then "Scrap" is back on Alice's board

  @UNDO-16b @ui
  Scenario: One undo restores two merged edits
    Given a note "Scrap" at (40, 40)
    And a note "Blocker" at (250, 20)
    And Alice's op requests are held
    When Alice drags "Blocker" to (260, 30)
    And Alice drags "Scrap" to (100, 100)
    And Alice drags "Scrap" to (150, 120)
    And Alice's held ops go through
    Then Alice's undo depth is 2
    When Alice presses undo
    Then "Scrap" is at (40, 40) in Alice's model

  @UNDO-6 @decorations @ui
  Scenario: Undoing a decoration toggle restores the line's decorations
    Given a straight line "Rope" from (10, 10) to (100, 60)
    And Alice selected "Rope"
    And Alice ticked "double" in the popover
    When Alice presses undo
    Then "Rope" has no decorations in Alice's model
