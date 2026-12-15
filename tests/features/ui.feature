@interface
Feature: User interface
  Tools and on-screen states of the board.

  Background:
    Given a board open for Alice in a new chamber

  @UI-1 @mapping @ui
  Scenario Outline: Each tool can be selected
    When Alice selects the <tool> tool
    Then the <tool> tool is active

    Examples:
      | tool       |
      | pan        |
      | select     |
      | room       |
      | frame      |
      | POI        |
      | note       |
      | line       |
      | beckon     |

    @ruler
    Examples: Ruler
      | tool  |
      | ruler |

  @UI-1 @ruler @UI-98 @hex @ui
  Scenario: The tool bar orders the tools
    Then Alice's tool bar shows the tools pan, select, room, hex, POI, note, line, frame, beckon, ruler in that order

  @UI-1b @ui
  Scenario: The wheel zooms the view
    When Alice scrolls the wheel over the canvas
    Then the zoom level changes

  @UI-1b @ui
  Scenario: The reset control restores the zoom
    Given Alice zoomed the view
    When Alice clicks the zoom reset control
    Then the zoom level is 100%

  @UI-1b @ui
  Scenario: A square spans 40 pixels at 100%
    When Alice clicks the zoom reset control
    Then one square spans 40 screen pixels on Alice's board

  @UI-1c @ui
  Scenario Outline: The view pans
    When Alice pans the view using <method>
    Then the view origin changes
    And Alice sent no op during the gesture

    Examples:
      | method        |
      | space-drag    |
      | a middle-drag |
      | a right-drag  |

  @UI-1c @ui
  Scenario: A right press on the canvas opens no context menu
    When Alice right-clicks the canvas
    Then the browser's context menu stays closed

  @UI-1d @ui
  Scenario Outline: A key chooses a tool
    Given Alice selected the select tool
    When Alice presses the <key> key
    Then the <tool> tool is active

    Examples:
      | key | tool   |
      | 1   | pan    |
      | 2   | select |
      | 3   | room   |
      | R   | frame  |
      | Q   | POI    |
      | W   | note   |
      | E   | line   |
      | A   | beckon |

    @ruler
    Examples: Ruler shortcut
      | key | tool  |
      | Z   | ruler |

  @UI-1d @ui
  Scenario: A tool key typed into a note leaves the tool unchanged
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice opened "A" for editing
    When Alice presses the Q key
    Then the select tool is active

  @UI-1d @ui
  Scenario: A tool key with Ctrl leaves the tool unchanged
    Given Alice selected the select tool
    When Alice presses Ctrl+Q
    Then the select tool is active

  @UI-1e @ui
  Scenario Outline: A tool button shows its key
    Then the <tool> tool button shows the key <key>

    Examples:
      | tool   | key |
      | pan    | 1   |
      | select | 2   |
      | room   | 3   |
      | frame  | R   |
      | POI    | Q   |
      | note   | W   |
      | line   | E   |
      | beckon | A   |

    @ruler
    Examples: Ruler key
      | tool  | key |
      | ruler | Z   |

  @UI-2 @ui
  Scenario Outline: Dragging out a box creates one object
    When Alice drags a box with the <tool> tool from (100, 100) to (200, 160)
    Then Alice sent exactly 1 op during the gesture
    And Alice's model contains a <kind> at (100, 100) sized 100 by 60

    Examples:
      | tool  | kind  |
      | room  | room  |
      | POI   | POI   |

  @UI-2b @ui
  Scenario: The popover edits a room size
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    When Alice types width 8 in the popover
    Then "Hall" has size 80 by 20 in Alice's model

  @UI-2b @ui
  Scenario: The popover changes a room shape
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    When Alice picks shape "ellipse" in the popover
    Then "Hall" has shape "ellipse" in Alice's model

  @UI-2b @ui
  Scenario: The popover changes a fill color
    Given a POI "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    When Alice picks a fill color in the popover
    Then "Altar" has the chosen color in Alice's model

  @UI-2c @mapping @ui
  Scenario: The shape picker offers rect, ellipse and polygon
    Given a poly room "Hall" at (100, 100) sized 100 by 100 with points (0, 0) (1, 0) (0.5, 1)
    And Alice selected "Hall"
    Then the shape picker offers "rect, ellipse, poly"

  @UI-2c @poikinds @mapping @ui
  Scenario: The POI shape picker offers point, rect, ellipse and polygon
    Given a POI "Gate" at (100, 100) sized 10 by 10
    And Alice selected "Gate"
    Then the shape picker offers "point, rect, ellipse, poly"

  @UI-2c @mapping @ui
  Scenario: Picking a preset shape drops a polygon's points
    Given a poly room "Hall" at (100, 100) sized 100 by 100 with points (0, 0) (1, 0) (0.5, 1)
    And Alice selected "Hall"
    When Alice picks shape "rect" in the popover
    Then "Hall" has shape "rect" in Alice's model
    And "Hall" has no points in Alice's model

  @UI-2d @mapping @ui
  Scenario: Picking polygon turns a rect into its corners
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    When Alice picks shape "poly" in the popover
    Then "Hall" has shape "poly" in Alice's model
    And "Hall" has points (0, 0) (1, 0) (1, 1) (0, 1) in Alice's model

  @UI-2d @mapping @ui
  Scenario: Picking polygon traces an ellipse with 16 vertices
    Given an ellipse room "Pool" at (100, 100) sized 40 by 20
    And Alice selected "Pool"
    When Alice picks shape "poly" in the popover
    Then "Pool" has shape "poly" in Alice's model
    And "Pool" has 16 points in Alice's model

  @UI-2d @poikinds @mapping @ui
  Scenario: Picking polygon traces a POI ellipse with 16 vertices
    Given an ellipse POI "Pool" at (100, 100) sized 40 by 20
    And Alice selected "Pool"
    When Alice picks shape "poly" in the popover
    Then "Pool" has shape "poly" in Alice's model
    And "Pool" has 16 points in Alice's model

  @UI-2e @poiicons @poikinds @mapping @ui
  Scenario Outline: Picking another shape keeps a POI's icon
    Given a POI "Gate" at (100, 100) sized 20 by 20 with icon "star"
    And Alice selected "Gate"
    When Alice picks shape "<shape>" in the popover
    Then "Gate" has shape "<shape>" in Alice's model
    And "Gate" has icon "star" in Alice's model

    Examples:
      | shape   |
      | point   |
      | ellipse |
      | poly    |

  @UI-92 @poiicons @mapping @ui
  Scenario: The icon picker offers none and six icons
    Given a POI "Gate" at (100, 100) sized 10 by 10
    And Alice selected "Gate"
    Then the icon picker offers "none, circle, square, triangle, diamond, star, cross"

  @UI-92 @poiicons @poikinds @mapping @ui
  Scenario: The popover of a selected point POI shows its icon
    Given a point POI "Well" at (150, 150) with icon "star"
    When Alice selects "Well"
    Then the popover shows icon "star"

  @UI-92 @poiicons @mapping @ui
  Scenario: The popover of a POI without an icon shows none
    Given a POI "Gate" at (100, 100) sized 10 by 10
    When Alice selects "Gate"
    Then the popover shows icon "none"

  @UI-92b @poiicons @mapping @ui
  Scenario: Picking an icon marks a selected POI
    Given a POI "Gate" at (100, 100) sized 10 by 10
    And Alice selected "Gate"
    When Alice picks icon "star" in the popover
    Then Alice sent exactly 1 op during the gesture
    And "Gate" has icon "star" in Alice's model

  @UI-92b @poiicons @mapping @ui
  Scenario: Picking none removes a POI's icon
    Given a POI "Gate" at (100, 100) sized 10 by 10 with icon "star"
    And Alice selected "Gate"
    When Alice picks icon "none" in the popover
    Then Alice sent exactly 1 op during the gesture
    And "Gate" has no icon in Alice's model

  @UI-92c @poiicons @mapping @ui
  Scenario: Picking a POI's own icon sends no op
    Given a POI "Gate" at (100, 100) sized 10 by 10 with icon "star"
    And Alice selected "Gate"
    When Alice picks icon "star" in the popover
    Then Alice sent no op during the gesture

  @UI-4 @ui
  Scenario: The note tool opens the new note's page
    When Alice clicks (100, 100) with the note tool
    Then a note exists at (100, 100) in Alice's model
    And the note page is open

  @UI-43 @ui
  Scenario: A placed note uses the parchment default
    When Alice clicks (100, 100) with the note tool
    Then the new note has color "#f2e3bd" in Alice's model

  @OBJ-9m @UI-46o @ui
  Scenario: A placed note uses the default font size
    When Alice places a note "Page"
    And Alice opens "Page" for editing
    Then "Page" has font size 13 in Alice's model
    And the note page field shows font size 14

  @UI-42 @ui
  Scenario: Double-clicking a note opens its page
    Given a note "Scrap" at (100, 100) sized 80 by 40 with text "HP 12"
    When Alice double-clicks "Scrap"
    Then the note page is open
    And the selection is "Scrap"
    And Alice's render list includes "Scrap"

  @UI-46k @ui
  Scenario: The note page holds the source text
    Given a note "Sheet" at (100, 100) sized 140 by 80 with text:
      """
      # Inventory
      Potion **2**
      """
    When Alice double-clicks "Sheet"
    Then the note page field holds:
      """
      # Inventory
      Potion **2**
      """

  @UI-46 @ui
  Scenario: The note page opens near its note
    Given a note "Scrap" at (25, 25) sized 20 by 10
    When Alice double-clicks "Scrap"
    Then the note page is open near "Scrap"

  @UI-46 @ui
  Scenario: A note at the viewport edge opens a clamped page
    Given a note "Edge" at (295, 155) sized 15 by 10
    When Alice double-clicks "Edge"
    Then the note page lies inside the viewport

  @UI-46b @ui
  Scenario: The note page size ignores the note's box
    Given a note "Small" at (25, 25) sized 20 by 10
    And a note "Large" at (125, 25) sized 125 by 75
    When Alice opens the pages of "Small" and "Large"
    Then the two note pages have the same size

  @UI-46b @ui
  Scenario: The note page size ignores zoom
    Given a note "Scrap" at (100, 100) sized 80 by 40
    And Alice opened "Scrap" for editing
    And Alice recorded the note page size
    When Alice zoomed the view
    And Alice opens "Scrap" for editing
    Then the note page keeps its recorded size

  @UI-46c @ui
  Scenario: Long note text scrolls on the page
    Given a note "Scrap" at (100, 100) sized 80 by 40 with 60 lines of text
    When Alice opens "Scrap" for editing
    Then the note page field scrolls

  @UI-46m @ui
  Scenario: The note page shows about 25 lines without scrolling
    Given a note "Sheet" at (100, 100) sized 80 by 40 with 25 lines of text
    When Alice opens "Sheet" for editing
    Then the note page field shows about 25 lines
    And the note page field does not scroll vertically

  @UI-46p @ui
  Scenario: The note page legend lists the note markup
    Given a note "Scrap" at (100, 100) sized 80 by 40
    When Alice double-clicks "Scrap"
    Then the note page legend below its text field shows:
      """
      # Heading
      ## Smaller
      **bold**
      ---
      ->center<-
      \**kept**
      """

  @UI-46q @ui
  Scenario: A double-click on the legend keeps the note edit
    Given a note "Scrap" at (100, 100) sized 160 by 80 with text:
      """
      HP 12
      AC 14
      """
    And Alice double-clicked the drawn text of "Scrap" at line 2, after 2 characters
    When Alice double-clicks the "**bold**" entry of the note page legend
    Then Alice sent no op during the gesture
    And the note editor is open
    And the note page field holds:
      """
      HP 12
      AC 14
      """
    And the note page caret sits after 2 characters of source line 2

  @UI-46l @ui
  Scenario: The page field scrolls sideways with wrap off
    Given a note "Scrap" at (100, 100) sized 200 by 80 with wrap off and text "one two three four five six seven eight nine ten one two three four five six seven eight nine ten"
    When Alice double-clicks "Scrap"
    Then the page field scrolls sideways

  @UI-46l @ui
  Scenario: The page field wraps with wrap on
    Given a note "Scrap" at (100, 100) sized 200 by 80 with text "one two three four five six seven eight nine ten one two three four five six seven eight nine ten"
    When Alice double-clicks "Scrap"
    Then the page field wraps its text

  @UI-4b @ui
  Scenario: Note text is sent when editing ends
    Given a note "Scrap" at (100, 100) sized 80 by 40
    When Alice edits "Scrap" typing "hidden door"
    And Alice finishes editing
    Then Alice sent exactly 1 op during the gesture
    And "Scrap" has text "hidden door" in Alice's model

  @UI-4d @ui
  Scenario: Ending an unchanged edit sends nothing
    Given a note "Scrap" at (100, 100) sized 80 by 40
    When Alice opens "Scrap" for editing
    And Alice finishes editing
    Then Alice sent no op during the gesture

  @UI-4c @ui
  Scenario: A drag handle resizes a note
    Given a note "Scrap" at (40, 40) sized 30 by 20
    And Alice selected "Scrap"
    When Alice drags the bottom-right handle of "Scrap" to (102, 87)
    Then "Scrap" has size 60 by 50 in Alice's model

  @UI-38 @OBJ-10b @ui
  Scenario: A drag handle resizes an image in proportion
    Given Alice turned snapping off
    And Alice uploaded a 300 by 200 PNG
    And an image "Map" referencing that upload at (40, 40) sized 75 by 50
    And Alice selected "Map"
    When Alice drags the bottom-right handle of "Map" to (100, 140)
    Then "Map" has size 150 by 100 in Alice's model

  @UI-38b @ui
  Scenario: A stretched image regains its proportions when resized
    Given Alice turned snapping off
    And Alice uploaded a 300 by 200 PNG
    And an image "Map" referencing that upload at (40, 40) sized 75 by 75
    And Alice selected "Map"
    When Alice drags the bottom-right handle of "Map" to (140, 120)
    Then "Map" has size 120 by 80 in Alice's model

  @UI-38c @ui
  Scenario: An image resize snaps its longer side to the half-grid
    Given Alice uploaded a 500 by 100 PNG
    And an image "Map" referencing that upload at (40, 40) sized 125 by 25
    And Alice selected "Map"
    When Alice drags the bottom-right handle of "Map" to (117, 52)
    Then "Map" has size 75 by 15 in Alice's model

  @UI-5 @ui
  Scenario: Dropping an image uploads it then adds it
    When Alice drops a 300 by 200 image on the canvas
    Then one upload was sent before exactly 1 op
    And Alice's model contains an image

  @UI-5b @ui
  Scenario: Pasting an image uploads it then adds it
    Given Alice has a 400 by 200 image on the clipboard
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then one upload was sent before exactly 1 op
    And Alice's model contains an image

  @UI-5b @ui
  Scenario: A pasted image is centered on the pointer
    Given Alice has a 400 by 200 image on the clipboard
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then the new image is at (100, 75) in Alice's model

  @UI-5b @ui
  Scenario: A pasted image with the pointer off the board lands in the middle of the view
    Given Alice has a 400 by 200 image on the clipboard
    And Alice moved the pointer off the board
    When Alice presses Ctrl+V
    Then the new image is centered in Alice's view

  @UI-5b @ui
  Scenario: A pasted image becomes the selection
    Given Alice has a 400 by 200 image on the clipboard
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then the selection is the new image

  @UI-5c @ui
  Scenario: A dropped image becomes the selection
    When Alice drops a 300 by 200 image on the canvas
    Then the selection is the new image

  @UI-7 @ui
  Scenario: A click selects an object
    Given a note "A" at (10, 10) sized 40 by 40
    When Alice clicks "A"
    Then the selection is "A"

  @UI-97b @ui
  Scenario: A click on another object replaces the selection
    Given a note "A" at (10, 10) sized 40 by 40
    And a note "B" at (100, 10) sized 40 by 40
    And Alice selected "A"
    When Alice clicks "B" with the select tool
    Then the selection is "B"

  @UI-97b @ui
  Scenario: A click with the pan tool clears the selection
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice selected the pan tool
    When Alice clicks (150, 100) with the pan tool
    Then nothing is selected
    And Alice sent no op during the gesture
    And the pan tool is active

  @UI-7 @ui
  Scenario: Shift-click extends the selection
    Given a note "A" at (10, 10) sized 40 by 40
    And a note "B" at (100, 10) sized 40 by 40
    And Alice selected "A"
    When Alice shift-clicks "B"
    Then the selection is "A, B"

  @UI-7d @ui
  Scenario: Shift-click on a selected object deselects it
    Given a note "A" at (10, 10) sized 40 by 40
    And a note "B" at (100, 10) sized 40 by 40
    And Alice selected "A, B"
    When Alice shift-clicks "A"
    Then the selection is "B"

  @UI-7c @mapping @ui
  Scenario: A click in an ellipse's box corner selects nothing
    Given an ellipse room "Pool" at (100, 100) sized 100 by 100
    When Alice clicks (105, 105) with the select tool
    Then nothing is selected

  @UI-7c @poikinds @mapping @ui
  Scenario: A click in an ellipse POI's box corner selects nothing
    Given an ellipse POI "Pool" at (100, 100) sized 100 by 100
    When Alice clicks (105, 105) with the select tool
    Then nothing is selected

  @UI-7c @mapping @ui
  Scenario: A click outside a POI's outline hits the object below
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    And a poly POI "Spire" at (100, 100) sized 100 by 100 with points (0.5, 0) (1, 1) (0, 1)
    When Alice clicks (105, 105) with the select tool
    Then the selection is "Hall"

  @UI-7c @mapping @ui
  Scenario: A click inside a polygon's outline selects it
    Given a poly room "Hall" at (100, 100) sized 100 by 100 with points (0, 0) (0.1, 0) (0.1, 0.9) (1, 0.9) (1, 1) (0, 1)
    When Alice clicks (105, 150) with the select tool
    Then the selection is "Hall"

  @UI-7c @mapping @ui
  Scenario: A click inside a polygon's box but outside its outline selects nothing
    Given a poly room "Hall" at (100, 100) sized 100 by 100 with points (0, 0) (0.1, 0) (0.1, 0.9) (1, 0.9) (1, 1) (0, 1)
    When Alice clicks (150, 150) with the select tool
    Then nothing is selected

  @UI-68 @poikinds @mapping @ui
  Scenario: A click on a point POI's dot selects it over an attached line
    Given a point POI "Well" at (150, 150)
    And a line "Rope" from (50, 150) to "Well"
    When Alice clicks (150, 150) with the select tool
    Then the selection is "Well"

  @UI-68 @poikinds @mapping @ui
  Scenario: A click on a point POI's dot selects it over its selected line
    Given a point POI "Well" at (150, 150)
    And a line "Rope" from (50, 150) to "Well"
    And Alice selected "Rope"
    When Alice clicks (150, 150) with the select tool
    Then the selection is "Well"

  @UI-68 @poikinds @mapping @ui
  Scenario: A drag from a point POI's dot moves it over an attached line
    Given a point POI "Well" at (150, 150)
    And a line "Rope" from (50, 150) to "Well"
    When Alice drags from (150, 150) to (200, 150)
    Then "Well" is at (200, 150) in Alice's model
    And the first end of "Rope" is Free at (50, 150) in Alice's model

  @UI-68 @mapping @ui
  Scenario: A click inside a room beside an attached line's tip selects the room
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And a line "Rope" from (200, 110) to "Hall"
    When Alice clicks (139, 110) with the select tool
    Then the selection is "Hall"

  @UI-68 @mapping @ui
  Scenario: A click on a line inside the room it is attached to selects the line
    Given a rect room "Hall" at (100, 100) sized 100 by 60
    And a note "Scrap" at (10, 10) sized 10 by 10 inside "Hall"
    And a line "Rope" from "Scrap" to "Hall" inside "Hall"
    When Alice clicks (132.5, 122.5) with the select tool
    Then the selection is "Rope"

  @UI-68b @mapping @ui
  Scenario: A line crossing an object it is not attached to is selected where it crosses
    Given a note "Scrap" at (100, 100) sized 40 by 40
    And a line "Rope" from (80, 120) to (160, 120)
    When Alice clicks (120, 120) with the select tool
    Then the selection is "Rope"

  @UI-68c @poikinds @mapping @ui
  Scenario: A drag from the attached end of a selected line moves that end
    Given a point POI "Well" at (150, 150)
    And a line "Rope" from (50, 150) to "Well"
    And Alice selected "Rope"
    When Alice drags from (150, 150) to (200, 150)
    Then the last end of "Rope" is Free at (200, 150) in Alice's model

  @UI-7b @SYNC-12 @ui
  Scenario: The Del key deletes the selection with one op
    Given a note "A" at (10, 10) sized 40 by 40
    And a note "B" at (100, 10) sized 40 by 40
    And Alice selected "A, B"
    When Alice presses Del
    Then Alice sent exactly 1 op during the gesture

  @UI-7b @ui
  Scenario: The Backspace key deletes the selection
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    When Alice presses Backspace
    Then "A" is gone from Alice's board

  @UI-7b @ui
  Scenario: The popover deletes the selection
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    When Alice clicks delete in the popover
    Then "Hall" is gone from Alice's board

  @UI-8 @ui
  Scenario: Snapping starts on
    Then snapping is on

  @UI-8 @ui
  Scenario: Toggling snapping stays local to one client
    Given a board open for Bob in the same chamber
    When Alice turns snapping off
    Then snapping is on for Bob

  @UI-62 @ui
  Scenario: The snap toggle follows the tool buttons
    Then Alice's snap to grid toggle comes right after the tool buttons

  @UI-62 @ui
  Scenario: The snap toggle reads snap
    Then Alice's snap to grid toggle reads "snap"

  @UI-62d @ruler @UI-98 @ui
  Scenario: Each tool bar control holds its label and key
    Then every control of Alice's tool bar holds its label and key

  @UI-62 @ui
  Scenario: The snap toggle shows snapping off
    Given Alice turned snapping off
    Then Alice's snap to grid toggle is unpressed

  @UI-62b @ui
  Scenario: The X key turns snapping off
    When Alice presses the X key
    Then snapping is off

  @UI-62b @ui
  Scenario: The X key turns snapping back on
    Given Alice turned snapping off
    When Alice presses the X key
    Then snapping is on

  @UI-62b @ui
  Scenario: X typed into a note leaves snapping on
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice opened "A" for editing
    When Alice presses the X key
    Then snapping is on

  @UI-62b @ui
  Scenario: Ctrl+X leaves snapping on
    When Alice presses Ctrl+X
    Then snapping is on

  @UI-62b @ui
  Scenario: Holding X toggles snapping once
    When Alice holds the X key down until it repeats
    Then snapping is off

  @UI-1e @UI-62b @ui
  Scenario: The snap to grid toggle shows its key
    Then Alice's snap to grid toggle shows the key X

  @UI-62c @ui
  Scenario: A drag keeps the snapping it started with
    When Alice drags a box with the room tool from (103, 104) to (198, 156), pressing the X key midway
    Then Alice's model contains a room at (100, 100) sized 100 by 60

  @UI-62c @mapping @ui
  Scenario: A polygon's next vertex follows toggled snapping
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    And Alice clicked points (43, 44) and (138, 42) with the room tool
    When Alice presses the X key
    And Alice clicks points (92, 137) with the room tool
    And Alice presses Enter
    Then Alice's render list outlines the new room through (40, 40) (140, 40) (92, 137)

  @UI-8b @ui
  Scenario: A created room snaps to the grid
    When Alice drags a box with the room tool from (103, 104) to (198, 156)
    Then Alice's model contains a room at (100, 100) sized 100 by 60

  @UI-8b @ui
  Scenario: A moved room snaps to the grid
    Given a rect room "Hall" at (40, 40) sized 40 by 20
    When Alice drags "Hall" so its anchor lands at (73, 107)
    Then "Hall" is at (70, 110) in Alice's model

  @UI-8b @ui
  Scenario: A room resize snaps to the grid
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    When Alice drags the bottom-right handle of "Hall" to (183, 147)
    Then "Hall" has size 80 by 50 in Alice's model

  @UI-8b @ui
  Scenario: A placed note snaps to the grid
    When Alice clicks (103, 104) with the note tool
    Then a note exists at (100, 100) in Alice's model

  @UI-8b @ui
  Scenario: A moved note snaps to the grid
    Given a note "Scrap" at (40, 40) sized 20 by 10
    When Alice drags "Scrap" so its anchor lands at (73, 107)
    Then "Scrap" is at (70, 110) in Alice's model

  @UI-8b @ui
  Scenario: A note resize snaps to the grid
    Given a note "Scrap" at (100, 100) sized 80 by 40
    And Alice selected "Scrap"
    When Alice drags the bottom-right handle of "Scrap" to (183, 147)
    Then "Scrap" has size 80 by 50 in Alice's model

  @UI-8b @LINE-5c @mapping @ui
  Scenario: A drawn line's free ends snap to the grid
    When Alice drags with the line tool from (13, 12) to (57, 18)
    Then the new line's ends are at (10, 10) and (60, 20)

  @UI-8b @mapping @ui
  Scenario: Polygon vertices snap to the grid
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (43, 44), (138, 42), and (92, 137) with the room tool
    And Alice presses Enter
    Then Alice's render list outlines the new room through (40, 40) (140, 40) (90, 140)

  @UI-8b @UI-28 @mapping @ui
  Scenario: A dragged vertex snaps to the grid
    Given a poly room "Hall" at (40, 40) sized 100 by 100 with points (0, 0) (1, 0) (0.5, 1)
    And Alice selected "Hall"
    When Alice drags the vertex of "Hall" at (90, 140) to (43, 137)
    Then "Hall" has points (0, 0) (1, 0) (0, 1) in Alice's model

  @UI-8c @poikinds @mapping @ui
  Scenario: A moved POI snaps to the half-grid
    Given a POI "Gate" at (40, 40) sized 10 by 10
    When Alice drags "Gate" so its anchor lands at (73, 107)
    Then "Gate" is at (75, 105) in Alice's model

  @UI-8c @poikinds @mapping @ui
  Scenario: A POI resize snaps to the half-grid
    Given a POI "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    When Alice drags the bottom-right handle of "Altar" to (133, 147)
    Then "Altar" has size 35 by 45 in Alice's model

  @UI-8c @poikinds @mapping @ui
  Scenario: POI polygon vertices snap to the half-grid
    Given Alice selected the POI tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (43, 44), (138, 42), and (92, 137) with the POI tool
    And Alice presses Enter
    Then Alice's render list outlines the new POI through (45, 45) (140, 40) (90, 135)

  @UI-8d @ui
  Scenario: A dropped image snaps to the half-grid
    When Alice drops a 300 by 200 image on the canvas at (103, 104)
    Then the new image is at (105, 105) in Alice's model

  @UI-8d @ui
  Scenario: A moved image snaps to the half-grid
    Given Alice uploaded a 300 by 200 PNG
    And an image "Map" referencing that upload at (40, 40) sized 75 by 50
    When Alice drags "Map" so its anchor lands at (73, 107)
    Then "Map" is at (75, 105) in Alice's model

  @UI-8d @UI-5b @ui
  Scenario: A pasted image snaps to the half-grid
    Given Alice has a 400 by 200 image on the clipboard
    When Alice presses Ctrl+V with the pointer at (153, 102)
    Then the new image is at (105, 75) in Alice's model

  @UI-8e @poikinds @mapping @ui
  Scenario Outline: A moved POI smaller than the grid centers in its cell
    Given <article> <shape> POI "Gate" at (100, 100) sized 5 by 5
    When Alice drags "Gate" so its center lands at (133, 127)
    Then Alice's render list has the center of "Gate" at (135, 125)

    Examples:
      | article | shape   |
      | a       | rect    |
      | an      | ellipse |

  @UI-8e @poikinds @mapping @ui
  Scenario: A POI narrower than the grid centers across its column
    Given a POI "Bench" at (100, 100) sized 5 by 15
    When Alice drags "Bench" so its center lands at (133, 147)
    Then Alice's render list has the center of "Bench" at (135, 147.5)

  @UI-8e @UI-8c @poikinds @mapping @ui
  Scenario: A moved POI of a square or more snaps its corner
    Given a POI "Dais" at (100, 100) sized 15 by 15
    When Alice drags "Dais" so its center lands at (133, 147)
    Then "Dais" is at (125, 140) in Alice's model

  @UI-8e @poikinds @mapping @ui
  Scenario: A moved polygon POI snaps its corner
    Given a poly POI "Spire" at (100, 100) sized 5 by 5 with points (0.5, 0) (1, 1) (0, 1)
    When Alice drags "Spire" so its center lands at (133, 127)
    Then "Spire" is at (130, 125) in Alice's model

  @UI-8e @UI-34e @poikinds @mapping @ui
  Scenario: A pasted POI smaller than the grid centers in its cell
    Given a POI "Gate" at (100, 100) sized 5 by 5
    And Alice selected "Gate"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (133, 127)
    Then Alice's render list has the center of the new POI at (135, 125)

  @UI-8e @UI-37c @poikinds @mapping @ui
  Scenario: A group move centers a dragged POI smaller than the grid
    Given a POI "Gate" at (100, 100) sized 5 by 5
    And a note "B" at (200, 100) sized 40 by 40
    And Alice selected "Gate, B"
    When Alice drags "Gate" so its center lands at (133, 127)
    Then Alice's render list has the center of "Gate" at (135, 125)
    And "B" is at (232.5, 122.5) in Alice's model

  @UI-8e @UI-5 @ui
  Scenario: A dropped image smaller than the grid centers in its cell
    When Alice drops a 20 by 20 image on the canvas at (106, 104)
    Then the new image is at (107.5, 102.5) in Alice's model

  @UI-8e @ui
  Scenario: A moved image smaller than the grid centers in its cell
    Given Alice uploaded a 20 by 20 PNG
    And an image "Token" referencing that upload at (100, 100) sized 5 by 5
    When Alice drags "Token" so its center lands at (133, 127)
    Then Alice's render list has the center of "Token" at (135, 125)

  @UI-8b @ui
  Scenario: Snapping off keeps exact positions
    Given Alice turned snapping off
    When Alice drags a box with the room tool from (103, 104) to (198, 156)
    Then Alice's model contains a room at (103, 104) sized 95 by 52

  @UI-9 @ui
  Scenario: Renaming in the top bar reaches other members
    Given a board open for Bob in the same chamber
    When Alice renames the chamber to "Vault" in the top bar
    Then Bob's top bar shows "Vault"

  @UI-80 @ui
  Scenario: The chamber name field widens to show another member's longer name
    When another member renames the chamber to "The Drowned Hall of the Seventh Sealed Ossuary"
    Then Alice's chamber name field shows the whole of "The Drowned Hall of the Seventh Sealed Ossuary"

  @UI-80b @ui
  Scenario: A very long chamber name keeps the member controls on the first row
    Given Alice's window is 640 pixels wide
    And another member renamed the chamber to a 120-character name
    Then Alice's rename button, roster count and skull button stay on the top bar's first row with the chamber name field

  @UI-81 @ui
  Scenario: The chamber name field describes the whole chamber name
    Given another member renamed the chamber to a 120-character name
    Then Alice's chamber name field is described by the whole chamber name

  @UI-82 @ui
  Scenario: The tab title follows a rename
    Given a board open for Bob in the same chamber
    When Alice renames the chamber to "Vault" in the top bar
    Then Bob's tab title is "Vault"

  @UI-50 @ui
  Scenario: The rename button sits beside the roster count
    Then Alice's rename button is beside the roster count

  @UI-51 @ui
  Scenario: The top bar holds no grid or zoom controls
    Then Alice's top bar has no grid or zoom controls

  @UI-88 @ui
  Scenario: Help sits left of rename
    Then Alice's help button is beside the rename button

  @UI-88b @ui
  Scenario: The zoom group sits over the lower-left corner of the canvas
    Then Alice's zoom group lies in the lower-left corner of the canvas

  @UI-88c @ui
  Scenario: The zoom group stacks its controls
    Then Alice's zoom group reads from top to bottom "zoom +", "100%", "zoom -", "reset zoom"

  @UI-88d @ui
  Scenario: The zoom readout rounds the zoom
    When Alice clicks the "zoom +" button 3 times
    Then Alice's zoom readout reads "195%"

  @UI-88d @ui
  Scenario: The zoom readout follows the wheel
    When Alice scrolls the wheel over the canvas
    Then Alice's zoom readout shows her zoom as a whole percentage

  @UI-88d @ui
  Scenario: The zoom readout returns to 100% on reset
    Given Alice zoomed the view
    When Alice clicks the zoom reset control
    Then Alice's zoom readout reads "100%"

  @UI-63 @ui
  Scenario: Every bar control is reachable in a 640-pixel window
    Given Alice's window is 640 pixels wide
    Then every control of Alice's top bar and tool bar is fully visible

  @UI-63 @ui
  Scenario: Every bar control is reachable in a 640-pixel window under a very long chamber name
    Given Alice's window is 640 pixels wide
    And another member renamed the chamber to a 120-character name
    Then every control of Alice's top bar and tool bar is fully visible

  @UI-63b @ui
  Scenario: The zoom group stays reachable in a 640 by 480 window
    Given Alice's window is 640 by 480 pixels
    When Carol joins the chamber
    And Carol connects
    Then Alice sees a join notice naming "Carol"
    And every control of Alice's zoom group is fully visible

  @UI-64 @ui
  Scenario: The canvas starts below a wrapped tool bar
    Given Alice's window is 640 pixels wide
    Then Alice's canvas starts below the tool bar

  @UI-65 @ui
  Scenario: The popover opens below a wrapped tool bar
    Given Alice's window is 640 pixels wide
    And a rect room "Crypt" at (10, 10) sized 40 by 30
    And Alice selected "Crypt"
    Then Alice's popover starts below the tool bar

  @UI-65 @ui
  Scenario: The disconnected banner shows below a wrapped tool bar
    Given Alice's window is 640 pixels wide
    When Alice's connection is lost
    Then Alice's disconnected banner starts below the tool bar

  @UI-65 @ui
  Scenario: The resyncing indicator shows below a wrapped tool bar
    Given Alice's window is 640 pixels wide
    And Alice's connection was lost
    When the connection returns with the snapshot delayed
    Then Alice's resyncing indicator starts below the tool bar

  @UI-46 @ui
  Scenario: A note page on a wrapped board opens below the bars
    Given Alice's window is 640 pixels wide
    And a note "Top" at (25, 0) sized 20 by 10
    When Alice double-clicks "Top"
    Then the note page lies inside the viewport

  @UI-50 @ui
  Scenario: Rename stays beside the roster count in a narrow window
    Given Alice's window is 480 pixels wide
    Then Alice's rename button is beside the roster count

  @UI-66 @ui
  Scenario: A tall popover stays inside a short window
    Given Alice's window is 1280 by 360 pixels
    And a rect room "Crypt" at (10, 10) sized 40 by 30
    And Alice selected "Crypt"
    Then Alice's popover lies inside the window

  @UI-66b @ui
  Scenario: A tall popover scrolls to its last row
    Given Alice's window is 1280 by 360 pixels
    And a rect room "Crypt" at (10, 10) sized 40 by 30
    And Alice selected "Crypt"
    When Alice scrolls the popover to its delete button
    Then Alice's popover delete button is visible inside the popover

  @UI-67 @mapping @ui
  Scenario: A click moved 4 pixels still places a POI
    When Alice clicks (133, 147) with the POI tool, moving (4, 0) screen pixels before the release
    Then Alice sent exactly 1 op during the gesture

  @UI-67b @mapping @ui
  Scenario: A moved click places the POI at its press
    Given Alice turned snapping off
    When Alice clicks (133, 147) with the POI tool, moving (4, 0) screen pixels before the release
    Then Alice's model contains a POI at (130.5, 144.5) sized 5 by 5

  @UI-67c @mapping @ui
  Scenario: A slightly moved click with the room tool places a room of the tool's size
    Given Alice turned snapping off
    When Alice clicks (133, 147) with the room tool, moving (3, 3) screen pixels before the release
    Then Alice's model contains a room at (113, 132) sized 40 by 30
    And Alice sent exactly 1 op during the gesture

  @UI-67c @ui
  Scenario: A slightly moved click on a note leaves it in place
    Given Alice turned snapping off
    And a note "A" at (10, 10) sized 40 by 40
    When Alice clicks "A", moving (2, 2) screen pixels before the release
    Then the selection is "A"
    And Alice sent no op during the gesture

  @UI-67d @ui
  Scenario: A press moved 5 pixels drags the note
    Given Alice turned snapping off
    And a note "A" at (10, 10) sized 40 by 40
    When Alice drags "A" by (5, 0) screen pixels
    Then "A" is at (11.25, 10) in Alice's model

  @UI-67d @mapping @ui
  Scenario: A drag brought back within 4 pixels is no click
    When Alice drags with the POI tool from (133, 147) through (20, 0) and back to (2, 0) screen pixels
    Then Alice sent no op during the gesture

  @UI-67e @ui
  Scenario: A middle-drag pans from its first pixel
    When Alice middle-drags the view by (2, 0) screen pixels
    Then the view origin moved by (2, 0) screen pixels

  @UI-67f @UI-28c @mapping @ui
  Scenario: A moved double-click removes the vertex at its second press
    Given a poly room "Hall" at (40, 40) sized 100 by 100 with points (0, 0) (1, 0) (1, 1) (0, 1)
    And Alice selected "Hall"
    When Alice double-clicks (141.25, 140), moving (4, 0) screen pixels before the second release
    Then Alice sent exactly 1 op during the gesture
    And "Hall" has points (0, 0) (1, 0) (0, 1) in Alice's model

  @UI-67g @UI-28c @mapping @ui
  Scenario: A double-click that drags a vertex keeps it
    Given Alice turned snapping off
    And a poly room "Hall" at (40, 40) sized 100 by 100 with points (0, 0) (1, 0) (1, 1) (0, 1)
    And Alice selected "Hall"
    When Alice double-clicks the vertex of "Hall" at (140, 140), moving (20, 0) screen pixels before the second release
    Then "Hall" has 4 points in Alice's model

  @UI-67g @UI-42 @ui
  Scenario: A double-click that drags a note opens no page
    Given Alice turned snapping off
    And a note "A" at (10, 10) sized 40 by 40
    When Alice double-clicks "A", moving (20, 0) screen pixels before the second release
    Then no note page is open

  @UI-10b @ui
  Scenario: The obol is displayed once after creation
    Given a visitor on the landing page
    When the visitor creates a chamber
    Then the obol is displayed
    And a warning says it cannot be shown again

  @UI-10d @ui
  Scenario: A chamber created from the landing page gets a generated name
    Given a visitor on the landing page
    When the visitor creates a chamber
    Then the created chamber has a generated name

  @UI-10c @ui
  Scenario: The shown obol can be copied
    Given a visitor shown the obol of a new chamber
    When the visitor copies the obol
    Then the clipboard holds the shown obol

  @UI-10e @ui
  Scenario: Copying the obol confirms on the button
    Given a visitor shown the obol of a new chamber
    When the visitor copies the obol
    Then the Copy button reads "Copied!"

  @UI-10f @ui @slow
  Scenario: The Copy button reads Copy again after two seconds
    Given a visitor shown the obol of a new chamber
    When the visitor copies the obol
    Then the Copy button still reads "Copied!" 1.5 seconds after the copy
    And the Copy button reads "Copy" within 3 seconds of the copy

  @UI-10f @ui @slow
  Scenario: Another copy restarts the confirmation
    Given a visitor shown the obol of a new chamber
    And the visitor copied the obol 1.5 seconds ago
    When the visitor copies the obol
    Then the Copy button still reads "Copied!" 1.5 seconds after the copy

  @UI-10g @UI-10c @ui
  Scenario: The confirmed Copy button still copies
    Given a visitor shown the obol of a new chamber
    And the visitor copied the obol
    And the clipboard was then overwritten
    When the visitor copies the obol
    Then the clipboard holds the shown obol

  @UI-10h @ui
  Scenario: A failed copy shows no confirmation
    Given a visitor shown the obol of a new chamber
    And the visitor's clipboard refuses writes
    When the visitor copies the obol
    Then the Copy button still reads "Copy"

  @UI-10i @ui
  Scenario: A free server opens a chamber without asking for a danake
    Given a visitor on the landing page
    When the visitor creates a chamber
    Then the obol is displayed
    And the landing page shows no danake field

  @CHAM-4 @ui
  Scenario: The landing page admits a visitor with the obol alone
    Given a visitor on the landing page
    When the visitor joins with the obol of Alice's chamber
    Then the visitor is on the board of Alice's chamber

  @UI-11 @ui
  Scenario: A failed join shows a message
    Given a visitor on the chamber join page
    When the visitor enters a wrong obol
    Then a join failure message is visible

  @CHAM-4h @ui
  Scenario: The join form refuses an obol for another chamber
    Given a visitor on the chamber join page
    When the visitor enters the obol of another chamber
    Then a join failure message is visible
    And the visitor has not joined the other chamber

  @UI-11 @ui
  Scenario: A lost connection shows the banner
    When Alice's connection is lost
    Then the disconnected banner is visible

  @UI-11 @ui
  Scenario: A restored connection shows the resync indicator
    Given Alice's connection was lost
    When the connection returns with the snapshot delayed
    Then the resyncing indicator is visible

  @UI-69 @ui
  Scenario: The disconnected banner says edits are paused
    When Alice's connection is lost
    Then the disconnected banner says "Edits are paused."

  @UI-69 @ui
  Scenario: The resyncing indicator says edits are paused
    Given Alice's connection was lost
    When the connection returns with the snapshot delayed
    Then the resyncing indicator says "Edits are paused."

  @UI-70 @ui
  Scenario: A change waiting on the server is marked after half a second
    Given Alice's event stream is paused
    When Alice places a note "Scrap"
    Then Alice's board first marks "Scrap" at least half a second after sending it

  @UI-70b @ui
  Scenario: A promptly confirmed change is never marked
    When Alice places a note "Scrap"
    Then Alice's board showed nothing unconfirmed during the gesture

  @UI-71 @ui
  Scenario: An unconfirmed placement is marked as changed
    Given Alice's event stream is paused
    When Alice places a note "Scrap"
    Then Alice's board marks "Scrap" as changed

  @UI-71 @SYNC-12 @ui
  Scenario: Every object of an unconfirmed group move is marked as changed
    Given a note "A" at (40, 40)
    And a note "B" at (150, 40)
    And Alice selected "A, B"
    And Alice's event stream is paused
    When Alice drags "A" to (100, 120)
    Then Alice's board marks "A, B" as changed

  @UI-71h @ui
  Scenario: An unconfirmed undo marks the object it moves
    Given a note "Scrap" at (40, 40)
    And Alice dragged "Scrap" to (150, 120)
    And Alice's event stream is paused
    When Alice presses Ctrl+Z
    Then Alice's board marks "Scrap" as changed

  @UI-71h @ui
  Scenario: An unconfirmed undo of a placement marks it as deleting
    Given Alice placed a note "Scrap"
    And Alice's event stream is paused
    When Alice presses Ctrl+Z
    Then Alice's board marks "Scrap" as deleting

  @UI-71b @ui
  Scenario: An unconfirmed delete stays drawn as deleting
    Given a note "Scrap" at (40, 40)
    And Alice selected "Scrap"
    And Alice's event stream is paused
    When Alice deletes the selection
    Then Alice's board marks "Scrap" as deleting
    And Alice's render list still holds "Scrap"

  @UI-71b @SYNC-12 @ui
  Scenario: Every object of an unconfirmed group delete is marked as deleting
    Given a note "A" at (40, 40)
    And a note "B" at (150, 40)
    And Alice selected "A, B"
    And Alice's event stream is paused
    When Alice deletes the selection
    Then Alice's board marks "A, B" as deleting

  @UI-71c @ui
  Scenario: An unconfirmed room delete marks the room's contents as deleting
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    And a note "Scrap" at (10, 10) sized 20 by 20 inside "Hall"
    And Alice selected "Hall"
    And Alice's event stream is paused
    When Alice deletes the selection
    Then Alice's board marks "Scrap" as deleting

  @UI-71d @ui
  Scenario: An unconfirmed room delete leaves an attached line unmarked
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    And a note "A" at (300, 140)
    And a straight line "Rope" from "Hall" to "A"
    And Alice selected "Hall"
    And Alice's event stream is paused
    When Alice deletes the selection
    Then Alice's board marks "Hall" as deleting
    And Alice's board does not mark "Rope"

  @UI-71e @ui
  Scenario: A changed object that is then deleted shows as deleting
    Given a note "Scrap" at (40, 40)
    And Alice's event stream is paused
    And Alice dragged "Scrap" to (150, 120)
    And Alice selected "Scrap"
    When Alice deletes the selection
    Then Alice's board marks "Scrap" as deleting

  @UI-72 @SYNC-15f @ui
  Scenario: Held note text marks its note as changed
    Given a note "Scrap" at (40, 40)
    And Alice opened "Scrap" for editing
    And Alice typed "hidden door"
    And Alice's connection was lost
    When Alice presses Esc
    Then Alice's board marks "Scrap" as changed

  @UI-73 @ui
  Scenario: An echoed change loses its mark
    Given Alice's event stream is paused
    And Alice placed an unconfirmed note "Scrap"
    And Alice's board marked "Scrap" as changed
    When the event stream resumes
    Then Alice's board marks no object

  @UI-73 @ui
  Scenario: A refused change loses its mark
    Given the server will reject Alice's next op after 1 second
    When Alice places a note "Scrap"
    Then Alice's board marked "Scrap" as changed during the gesture
    And Alice's board marks no object

  @UI-74 @ui
  Scenario: The top bar counts unconfirmed ops
    Given Alice's event stream is paused
    When Alice places a note "A"
    And Alice places a note "B"
    Then Alice's unconfirmed chip reads "2 unconfirmed"

  @UI-74 @ui
  Scenario: A chamber rename counts as an unconfirmed op
    Given Alice's event stream is paused
    When Alice renames the chamber to "The Drowned Crypt" in the top bar
    Then Alice's unconfirmed chip reads "1 unconfirmed"

  @UI-74 @ui
  Scenario: The unconfirmed chip goes once the ops are confirmed
    Given Alice's event stream is paused
    And Alice placed an unconfirmed note "Scrap"
    And Alice's unconfirmed chip read "1 unconfirmed"
    When the event stream resumes
    Then Alice's top bar shows no unconfirmed chip

  @UI-74b @ui
  Scenario Outline: The unconfirmed chip names its count
    Given Alice's event stream is paused
    When Alice places <notes>
    Then Alice's unconfirmed chip is named "<name>"

    Examples:
      | notes   | name                  |
      | 1 note  | 1 change unconfirmed  |
      | 2 notes | 2 changes unconfirmed |

  @UI-74c @ui
  Scenario: Held note text alone shows no unconfirmed chip
    Given a note "Scrap" at (40, 40)
    And Alice opened "Scrap" for editing
    And Alice typed "hidden door"
    And Alice's connection was lost
    When Alice presses Esc
    Then Alice's board marks "Scrap" as changed
    And Alice's top bar shows no unconfirmed chip

  @UI-74d @SYNC-15 @ui
  Scenario: The unconfirmed chip stays while edits are paused
    Given Alice's op requests fail
    And Alice placed an unconfirmed note "Scrap"
    When Alice's connection is lost
    Then Alice's unconfirmed chip reads "1 unconfirmed"

  @UI-24k @UI-24p @ui
  Scenario: A placement selects at the action
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice's op requests are held
    When Alice clicks (150, 150) with the POI tool
    Then Alice's selection holds the new POI on the board
    And Alice's board draws the new POI at (150, 150)

  @UI-24k @ui
  Scenario: A room placement selects at the action
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice's op requests are held
    When Alice drags a box with the room tool from (100, 100) to (200, 160)
    Then Alice's selection holds the new room on the board

  @UI-24k @UI-34h @ui
  Scenario: A paste selects at the action
    Given a note "A" at (40, 40) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+C
    And Alice's op requests are held
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then Alice's selection holds the new note on the board

  @UI-24k @UI-48e @ui
  Scenario: A duplicate selects at the action
    Given a note "A" at (100, 100) sized 40 by 40
    And Alice selected "A"
    And Alice's op requests are held
    When Alice presses Ctrl+D
    Then Alice's selection holds the new note on the board

  @UI-5c @UI-5d @ui
  Scenario: An image drop shows its final box
    Given Alice's next upload is held
    When Alice drops a 400 by 200 image at (150, 100)
    Then Alice's selection holds the pending image
    And Alice's render list includes "the pending image"
    And Alice's pending image is at (150, 100) sized 100 by 50

  @UI-5b @UI-5d @ui
  Scenario: An image paste shows its final box
    Given Alice has a 400 by 200 image on the clipboard
    And Alice's next upload is held
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then Alice's selection holds the pending image
    And Alice's render list includes "the pending image"
    And Alice's pending image is at (100, 75) sized 100 by 50

  @UI-5c @UI-24k @ui
  Scenario: An image drop selects the placeholder
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice's next upload is held
    When Alice drops a 300 by 200 image at (150, 100)
    Then Alice's selection holds the pending image
    And the selection is "the pending image"

  @UI-5b @UI-24k @ui
  Scenario: An image paste selects the placeholder
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice has a 400 by 200 image on the clipboard
    And Alice's next upload is held
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then Alice's selection holds the pending image
    And the selection is "the pending image"

  @UI-5e @UI-24q @ui
  Scenario: Moving a placeholder moves its add
    Given Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice drags the pending image by (20, 30)
    Then Alice's pending image is at (170, 130) sized 100 by 50
    When Alice's held upload goes through
    Then the pending image is the new image
    And the new image is at (170, 130) in Alice's model

  @UI-5h @UI-70c @ui
  Scenario: Deleting a pending image sends nothing
    Given Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice presses Backspace
    Then Alice sent no op during the gesture
    And Alice's render list holds no image
    And Alice has no notices
    And Alice's top bar shows no unconfirmed chip

  @UI-5h @UI-24n @ui
  Scenario: Deleting a pending image restores the earlier selection
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice presses Backspace
    Then the selection is still "A"

  @UI-5h @ui
  Scenario: A marker deleted before its read finishes leaves nothing
    Given Alice's image file reads are held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice presses Backspace
    And Alice's held image reads finish
    Then Alice sent no upload during the gesture
    And Alice's render list holds no image

  @UI-5i @ui
  Scenario: Deleting a pending image cancels its upload
    Given Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice presses Backspace
    Then Alice's held upload was cancelled

  @UI-5j @ui
  Scenario: An unreadable image shows a notice
    When Alice drops a text file named map.png on the canvas
    Then Alice sees a notice saying "That image could not be read."
    And Alice sent no upload during the gesture
    And Alice's render list holds no image
    And Alice's top bar shows no unconfirmed chip

  @UI-5j @UI-24n @ui
  Scenario: A failed image read restores the earlier selection
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice's image file reads are held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice's held image reads fail
    Then the selection is still "A"

  @UI-5k @ui
  Scenario Outline: A photo turned by its orientation keeps its upright box
    Given Alice's next upload is held
    When Alice drops a 300 by 200 <format> turned a quarter turn at (150, 100)
    Then Alice's selection holds the pending image
    And Alice's pending image is at (150, 100) sized 50 by 75

    Examples:
      | format |
      | JPEG   |
      | PNG    |

  @UI-5l @UI-29 @ui
  Scenario: A label typed on a pending image travels in its add
    Given Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice types label "Cellar" in the popover
    And Alice's held upload goes through
    Then "the pending image" has label "Cellar" in Alice's model
    And Alice sent exactly 1 op during the gesture

  @UI-5l @UI-30 @ui
  Scenario: A label dragged on a pending image travels in its add
    Given Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    And Alice typed label "Cellar" in the popover
    When Alice drags the label of "the pending image" by (20, 10)
    And Alice's held upload goes through
    Then "the pending image" has label offset (20, 10) in Alice's model
    And Alice sent exactly 1 op during the gesture

  @UI-5l @ui
  Scenario: Sending a pending image to the back travels in its add
    Given a note "A" at (100, 100) sized 40 by 40
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice clicks back in the popover
    And Alice's held upload goes through
    Then Alice's draw order is "the pending image, A"
    And Alice sent exactly 1 op during the gesture

  @UI-5q @UI-28c @ui
  Scenario: Removing a polygon room's vertex leaves a pending image in place
    Given a poly room "Hall" at (40, 40) sized 100 by 100 with points (0, 0.5) (0.2, 0) (1, 0) (1, 1) (0.2, 1)
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (60, 60)
    And Alice's selection holds the pending image
    And Alice's pending image is at (60, 60) sized 100 by 50
    And Alice selected "Hall"
    When Alice double-clicks the vertex of "Hall" at (40, 90)
    And Alice's held upload goes through
    Then Alice's render list has the center of "the pending image" at (110, 85)

  @UI-5q @ROOM-7b @ui
  Scenario: Another member's resize leaves a pending image in place
    Given a rect room "Hall" at (40, 40) sized 100 by 80
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (60, 60)
    And Alice's selection holds the pending image
    And Alice's pending image is at (60, 60) sized 100 by 50
    When another member resizes "Hall" to (20, 30) sized 120 by 90
    And Alice's held upload goes through
    Then Alice's render list has the center of "the pending image" at (110, 85)

  @UI-5q @SYNC-15 @ui
  Scenario: A resize seen in a resync snapshot leaves a pending image in place
    Given a rect room "Hall" at (40, 40) sized 100 by 80
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (60, 60)
    And Alice's selection holds the pending image
    And Alice's pending image is at (60, 60) sized 100 by 50
    And Alice's connection was lost
    When another member resizes "Hall" to (20, 30) sized 120 by 90 meanwhile
    And the connection returns
    Then Alice's pending image is at (60, 60) sized 100 by 50

  @UI-5q @ROOM-5 @ui
  Scenario: Another member's move carries a pending image
    Given a rect room "Hall" at (40, 40) sized 100 by 80
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (60, 60)
    And Alice's selection holds the pending image
    And Alice's pending image is at (60, 60) sized 100 by 50
    When another member moves "Hall" to (70, 60)
    Then Alice's pending image is at (90, 80) sized 100 by 50

  @UI-5q @ROOM-6c @UI-5h @ui
  Scenario: Another member's delete of a room cancels a pending image in it
    Given a rect room "Hall" at (40, 40) sized 100 by 80
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (60, 60)
    And Alice's selection holds the pending image
    And Alice's pending image is at (60, 60) sized 100 by 50
    When another member deletes "Hall"
    Then Alice's held upload was cancelled
    And Alice's render list holds no image
    And Alice has no notices

  @UI-5q @UI-7b @ui
  Scenario: Deleting a room cancels a pending image in it
    Given a rect room "Hall" at (40, 40) sized 100 by 80
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (60, 60)
    And Alice's selection holds the pending image
    And Alice's pending image is at (60, 60) sized 100 by 50
    And Alice selected "Hall"
    When Alice deletes the selection
    Then Alice's held upload was cancelled
    And Alice's render list holds no image

  @UI-5q @UI-5s @ui
  Scenario: A refused room delete leaves a pending image cancelled
    Given a rect room "Hall" at (40, 40) sized 100 by 80
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (60, 60)
    And Alice's selection holds the pending image
    And Alice's pending image is at (60, 60) sized 100 by 50
    And Alice selected "Hall"
    And the server will reject Alice's next op
    When Alice deletes the selection
    And the refusal reaches Alice
    Then Alice's held upload was cancelled
    And Alice's render list holds no image

  @UI-5q @FRAME-7 @ui
  Scenario: Another member's delete of a frame leaves a pending image in place
    Given a frame "Map" at (40, 40) sized 200 by 150
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (60, 60)
    And Alice's selection holds the pending image
    And Alice's pending image is at (60, 60) sized 100 by 50
    When another member deletes "Map"
    And Alice's held upload goes through
    Then "the pending image" has no parent in Alice's model
    And Alice's pending image is at (60, 60) sized 100 by 50

  @UI-5q @ROOM-7b @ui
  Scenario: A resize the server refuses leaves a pending image in place
    Given a rect room "Hall" at (40, 40) sized 100 by 80
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (60, 60)
    And Alice's selection holds the pending image
    And Alice's pending image is at (60, 60) sized 100 by 50
    And Alice selected "Hall"
    And the server will reject Alice's next op
    When Alice drags the top-left handle of "Hall" to (20, 30)
    And the refusal reaches Alice
    Then Alice's pending image is at (60, 60) sized 100 by 50

  @UI-5q @UI-37 @ui
  Scenario: A group move the server refuses puts a pending image back
    Given a note "A" at (200, 100) sized 40 by 40
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (60, 60)
    And Alice's selection holds the pending image
    And Alice's pending image is at (60, 60) sized 100 by 50
    And Alice selected "A, the pending image"
    And the server will reject Alice's next op
    When Alice drags "A" by (30, 20)
    And the refusal reaches Alice
    Then Alice's pending image is at (60, 60) sized 100 by 50

  @UI-5q @FRAME-4 @ui
  Scenario: A frame the server refuses leaves a pending image in place
    Given Alice's next upload is held
    And Alice dropped a 400 by 200 image at (60, 60)
    And Alice's selection holds the pending image
    And Alice's pending image is at (60, 60) sized 100 by 50
    And the server will reject Alice's next op
    When Alice drags a box with the frame tool from (40, 40) to (240, 160)
    And the refusal reaches Alice
    And Alice's held upload goes through
    Then "the pending image" has no parent in Alice's model
    And Alice's pending image is at (60, 60) sized 100 by 50

  @UI-5q @UI-37 @ui
  Scenario: A pending image moved with a group travels in its add
    Given a note "A" at (200, 100) sized 40 by 40
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (60, 60)
    And Alice's selection holds the pending image
    And Alice's pending image is at (60, 60) sized 100 by 50
    And Alice selected "A, the pending image"
    When Alice drags "A" by (30, 20)
    And Alice's held upload goes through
    Then Alice's pending image is at (90, 80) sized 100 by 50
    And Alice sent exactly 2 ops during the gesture

  @UI-5q @FRAME-4 @ui
  Scenario: A frame drawn around a pending image takes it in its add
    Given Alice's next upload is held
    And Alice dropped a 400 by 200 image at (60, 60)
    And Alice's selection holds the pending image
    And Alice's pending image is at (60, 60) sized 100 by 50
    When Alice drags a box with the frame tool from (40, 40) to (240, 160)
    And Alice's held upload goes through
    Then "the pending image" is a child of the new frame in Alice's model
    And Alice's pending image is at (60, 60) sized 100 by 50

  @UI-5r @SYNC-15 @ui
  Scenario: A resize refused while edits are paused leaves a pending image in place
    Given a rect room "Hall" at (40, 40) sized 100 by 80
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (60, 60)
    And Alice's selection holds the pending image
    And Alice's pending image is at (60, 60) sized 100 by 50
    And Alice selected "Hall"
    And Alice's connection was lost
    When Alice drags the top-left handle of "Hall" to (20, 30)
    Then Alice's pending image is at (60, 60) sized 100 by 50

  @UI-5r @SYNC-15 @ui
  Scenario: A label typed on a pending image while edits are paused is refused
    Given Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    And Alice typed label "Cellar" in the popover
    And Alice's connection was lost
    When Alice types label "Crypt" in the popover
    Then Alice sees a notice saying "Edits are paused until the connection returns."
    And Alice's render list labels "the pending image" with "Cellar"

  @UI-5r @SYNC-15 @ui
  Scenario: A pending image dragged while edits are paused snaps back
    Given Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    And Alice's pending image is at (150, 100) sized 100 by 50
    And Alice's connection was lost
    When Alice drags the pending image by (20, 30)
    Then Alice's pending image is at (150, 100) sized 100 by 50

  @UI-5r @UI-99h @ui
  Scenario: A marker drag refused while edits are paused keeps the paste point
    Given Alice has a 300 by 200 image on the clipboard
    And Alice's next upload is held
    And Alice's image file reads are held
    And Alice pressed Ctrl+V with the pointer at (148, 102)
    And Alice's selection holds the pending image
    And Alice's connection was lost
    When Alice drags the pending image by (20, 30)
    And the connection returns
    And Alice's held image reads finish
    Then Alice's pending image is at (110, 75) sized 75 by 50

  @UI-5s @UI-5h @ui
  Scenario: A pending image deleted while edits are paused is cancelled
    Given Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    And Alice's connection was lost
    When Alice presses Backspace
    Then Alice's render list holds no image
    And Alice has no notices

  @UI-5s @SYNC-15 @ui
  Scenario: Deleting a pending image with a note while edits are paused cancels only the image
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    And Alice selected "A, the pending image"
    And Alice's connection was lost
    When Alice presses Backspace
    Then Alice's render list holds no image
    And Alice's render list includes "A"
    And Alice sees a notice saying "Edits are paused until the connection returns."

  @UI-5t @LINE-5 @ui
  Scenario: A line drawn onto a pending image is refused
    Given Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice drags with the line tool from (40, 40) to (200, 125)
    Then Alice sent no op during the gesture
    And Alice's render list holds no line
    And Alice sees a notice saying "The image is still uploading."

  @UI-5t @LINE-5 @ui
  Scenario: A line end dragged onto a pending image is refused
    Given a line "Rope" from (40, 40) to (60, 40)
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice drags the last end of "Rope" to (200, 125)
    Then Alice sent no op during the gesture
    And Alice's render list places the last end of "Rope" at world (60, 40)
    And Alice sees a notice saying "The image is still uploading."

  @UI-5t @UI-24q @LINE-5 @ui
  Scenario: A line end released on an issued image attaches to it
    Given Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    And Alice's event stream is paused
    And Alice's held upload goes through
    When Alice drags with the line tool from (40, 40) to (200, 125)
    And the event stream resumes
    Then the last end of the new line is attached to "the pending image" in Alice's model
    And Alice has no notices

  @UI-5m @ui
  Scenario: Copying a pending image keeps the earlier copy
    Given a note "A" at (40, 40) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+C
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (300, 100)
    Then the new note has size 40 by 40 in Alice's model

  @UI-5m @ui
  Scenario: Copying a pending image with a note copies only the note
    Given a note "A" at (40, 40) sized 40 by 40
    And Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    And Alice selected "A, the pending image"
    When Alice presses Ctrl+C
    And Alice presses Ctrl+V with the pointer at (300, 150)
    Then Alice's model holds 2 objects
    And Alice has no notices

  @UI-5n @ui
  Scenario: Duplicating a pending image adds nothing
    Given Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice presses Ctrl+D
    Then Alice sent no op during the gesture
    And Alice has no notices

  @UI-5o @ui
  Scenario Outline: A dropped file the board cannot take is refused
    When Alice drops <file> on the canvas
    Then Alice sees a notice saying "Only PNG, JPEG, WebP and GIF images can be added."
    And Alice sent no upload during the gesture
    And Alice's render list holds no image
    And Alice's board showed nothing unconfirmed during the gesture

    Examples:
      | file           |
      | an SVG drawing |
      | a HEIC photo   |
      | a PDF document |

  @UI-5o @ui
  Scenario: A pasted file the board cannot take is refused
    When Alice pastes a PDF document on the board
    Then Alice sees a notice saying "Only PNG, JPEG, WebP and GIF images can be added."
    And Alice sent no upload during the gesture
    And Alice's render list holds no image

  @UI-5p @ui
  Scenario: A drop adds only the first image the board can take
    When Alice drops these files at (150, 100):
      | file               |
      | a PDF document     |
      | a 300 by 200 image |
      | a 400 by 200 image |
    Then one upload was sent before exactly 1 op
    And the new image has size 75 by 50 in Alice's model
    And Alice has no notices

  @UI-70c @UI-71f @UI-74e @ui
  Scenario: A placeholder counts from the drop
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice's next upload is held
    When Alice drops a 300 by 200 image at (150, 100)
    Then Alice's selection holds the pending image
    And Alice's unconfirmed chip reads "1 unconfirmed"
    And Alice's board marks "the pending image" as changed

  @UI-70d @UI-74 @ui
  Scenario: Two units count while an image add waits
    Given Alice's event stream is paused
    And Alice has a 400 by 200 image on the clipboard
    And Alice's next upload is held
    And Alice pressed Ctrl+V with the pointer at (150, 100)
    When Alice's held upload goes through
    Then Alice's unconfirmed chip reads "2 unconfirmed"
    When the event stream resumes
    Then Alice's top bar shows no unconfirmed chip

  @UI-71g @ui
  Scenario: Two causes show one changed mark
    Given Alice's event stream is paused
    And Alice has a 400 by 200 image on the clipboard
    And Alice's next upload is held
    And Alice pressed Ctrl+V with the pointer at (150, 100)
    When Alice's held upload goes through
    Then Alice's board shows one changed mark on "the new image"

  @UI-5g @UI-24n @ui
  Scenario: A lost image upload restores the earlier selection
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice's next upload will be lost
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then the selection is still "A"
    And Alice's render list holds no image

  @UI-5g @UI-24n @ui
  Scenario: A refused image add restores the earlier selection
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice has a 400 by 200 image on the clipboard
    And Alice's next upload is held
    And the server will reject Alice's next op
    And Alice pressed Ctrl+V with the pointer at (150, 100)
    When Alice's held upload goes through
    Then the selection is still "A"

  @UI-5g @ui
  Scenario: A pasted image finished while edits are paused leaves no placeholder
    Given Alice has a 400 by 200 image on the clipboard
    And Alice's next upload is held
    And Alice pressed Ctrl+V with the pointer at (150, 100)
    And Alice's connection was lost
    When Alice's held upload is answered
    Then Alice's render list holds no image

  @UI-5g @ui
  Scenario: A dropped image finished while edits are paused leaves no placeholder
    Given Alice's next upload is held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's connection was lost
    When Alice's held upload is answered
    Then Alice's render list holds no image

  @UI-5g @UI-24n @ui
  Scenario: An image finished while edits are paused restores the earlier selection
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice has a 400 by 200 image on the clipboard
    And Alice's next upload is held
    And Alice pressed Ctrl+V with the pointer at (150, 100)
    And Alice's connection was lost
    When Alice's held upload is answered
    Then the selection is still "A"

  @UI-74e @UI-70c @ui
  Scenario: An image finished while edits are paused leaves no unconfirmed chip
    Given Alice has a 400 by 200 image on the clipboard
    And Alice's next upload is held
    And Alice pressed Ctrl+V with the pointer at (150, 100)
    And Alice's connection was lost
    When Alice's held upload is answered
    Then Alice's top bar shows no unconfirmed chip

  @UI-24l @ui
  Scenario: A click after a placement keeps its own selection
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice's event stream is paused
    And Alice clicked (150, 150) with the POI tool
    And Alice selected "A"
    When the event stream resumes
    Then the selection is still "A"

  @UI-24l @ui
  Scenario: A click after a paste keeps nothing selected
    Given a note "A" at (40, 40) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+C
    And Alice's event stream is paused
    And Alice pressed Ctrl+V with the pointer at (150, 100)
    And Alice clicked (100, 160) with the select tool
    When the event stream resumes
    Then nothing is selected

  @UI-24l @ui
  Scenario: A click after a duplicate keeps its own selection
    Given a note "A" at (100, 100) sized 40 by 40
    And a note "B" at (200, 100) sized 40 by 40
    And Alice selected "B"
    And Alice's event stream is paused
    And Alice pressed Ctrl+D
    And Alice selected "A"
    When the event stream resumes
    Then the selection is still "A"

  @UI-24k @UI-24r @ui
  Scenario: The second of two placements owns the selection
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice's ops after the next one are held
    And Alice clicked (150, 150) with the POI tool
    And Alice clicked (250, 150) with the POI tool
    Then Alice's selection holds the new POI at (250, 150)

  @UI-24l @ui
  Scenario: The second placement stays the selection through its echo
    Given Alice's event stream is paused
    And Alice clicked (150, 150) with the POI tool
    And Alice clicked (250, 150) with the POI tool
    When the event stream resumes
    Then the selection is still the new POI

  @UI-24l @ui
  Scenario: A placement during an image upload keeps the selection
    Given Alice has a 400 by 200 image on the clipboard
    And Alice's next upload is held
    And Alice pressed Ctrl+V with the pointer at (150, 100)
    And Alice clicked (60, 60) with the POI tool
    When Alice's held upload goes through
    Then the selection is still the new POI

  @UI-24m @ui
  Scenario: Another member's add leaves the selection alone
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    When Bob joins the chamber
    And Bob adds a note "B" at (150, 100) sized 40 by 40
    Then the selection is still "A"

  @UI-24n @ui
  Scenario: A refused placement restores the earlier selection
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And the server will reject Alice's next op
    When Alice clicks (150, 150) with the POI tool
    Then the selection is still "A"

  @UI-24n @ui
  Scenario: A later selection keeps a refused placement from restoring
    Given a note "A" at (10, 10) sized 40 by 40
    And a note "B" at (200, 100) sized 40 by 40
    And Alice selected "A"
    And the server will reject Alice's next op after 1 second
    And Alice clicked (150, 150) with the POI tool
    When Alice selects "B"
    Then Alice has 1 notice
    And the selection is still "B"

  @UI-24n @ui
  Scenario: Undo restores the selection before a placement
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice placed a POI at (150, 100)
    When Alice presses undo
    Then the selection is still "A"

  @UI-24n @ui
  Scenario: A peer delete restores the selection before a placement
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice placed a POI at (150, 100)
    When another member deletes "the new POI"
    Then the selection is still "A"

  @UI-24o @ui
  Scenario: Redo leaves the selection alone
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice placed a POI at (150, 100)
    And Alice pressed undo
    When Alice presses redo
    Then the selection is still "A"

  @UI-24n @ui
  Scenario: Deleting a just-placed object restores the earlier selection
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice's event stream is paused
    And Alice clicked (150, 150) with the POI tool
    And Alice deleted the selection
    When the event stream resumes
    Then the selection is still "A"

  @UI-24s @ui
  Scenario: A selection made before an image shows keeps it
    Given a note "A" at (10, 10) sized 40 by 40
    And a note "B" at (200, 10) sized 40 by 40
    And Alice selected "A"
    And the clock is held for Alice's next image add
    And Alice's image file reads are held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice selected "B"
    When 120 ms pass on the held clock
    Then Alice's board shows an image marker at (150, 100)
    And the selection is still "B"

  @UI-24s @ui
  Scenario: A selection made during a slow image read keeps it
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice's next upload is held
    And Alice's image file reads are held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    And Alice selected "A"
    When Alice's held image reads finish
    Then Alice's pending image is at (150, 100) sized 100 by 50
    And the selection is still "A"

  @UI-24s @UI-24r @ui
  Scenario: The later of two image pastes begun together owns the selection
    Given the clock is held for Alice's next 2 image adds
    And Alice has a 400 by 200 image on the clipboard
    And Alice's image file reads are held
    And Alice pressed Ctrl+V with the pointer at (150, 100)
    And Alice pressed Ctrl+V with the pointer at (300, 100)
    When 120 ms pass on the held clock
    Then Alice's selection is the image marker at (300, 100)

  @UI-24s @UI-24n @ui
  Scenario: A restored selection does not keep an image from it
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice's op requests are held
    And the server will reject Alice's next op
    And Alice clicked (300, 150) with the POI tool
    And the clock is held for Alice's next image add
    And Alice's image file reads are held
    And Alice dropped a 400 by 200 image at (150, 100)
    When Alice's held ops go through
    And 120 ms pass on the held clock
    Then Alice's selection holds the pending image

  @UI-24s @ui
  Scenario: An image takes the selection when the selected object goes
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And the clock is held for Alice's next image add
    And Alice's image file reads are held
    And Alice dropped a 400 by 200 image at (150, 100)
    When another member deletes "A"
    And 120 ms pass on the held clock
    Then Alice's selection holds the pending image

  @UI-11 @MEM-2 @ui
  Scenario: A rejected op shows a transient notice
    Given the server will reject Alice's next op
    When Alice places a note "Scrap"
    Then Alice has 1 notice

  @UI-89 @ui
  Scenario: Refusals and playful notices stack in arrival order
    Given the server will reject Alice's next op
    When Carol joins the chamber
    And Carol connects
    Then Alice sees a join notice naming "Carol"
    When Alice places a note "Scrap"
    Then Alice has 1 notice
    When Dave joins the chamber
    And Dave connects
    Then Alice's notices read from top to bottom a join notice, a refusal and a join notice

  @UI-12 @ui
  Scenario: The client renders user text literally
    When a member with display name "<img src=x onerror=window.pwned=1>" joins
    And that member labels a room "<img src=x onerror=window.pwned=1>"
    Then the page has not run injected markup

  @UI-13 @ui
  Scenario Outline: The test seam is available
    Then window.__vtt exposes <member>

    Examples:
      | member        |
      | model         |
      | renderList    |
      | worldToScreen |
      | notices       |
      | undoDepth     |
      | redoDepth     |
      | selection     |
      | tool          |
      | view          |
      | snapping      |

  @UI-13 @ui
  Scenario: A presence notice is kept apart from other notices
    When Bob joins the chamber
    And Bob connects
    Then Alice sees a join notice naming "Bob"
    And Alice has no notices

  @UI-14 @ui
  Scenario: A lost soul is asked for a name
    Given a visitor on the chamber join page
    When the visitor enters the obol
    Then the name prompt is visible

  @UI-14 @ui
  Scenario: A name given in the prompt reaches the roster
    Given a visitor on the chamber join page
    And the visitor entered the obol
    When the visitor answers the name prompt with "Ann"
    Then Alice's roster shows "Alice, Ann"

  @UI-14 @ui
  Scenario: A dismissed prompt keeps the lost-soul name
    Given a visitor on the chamber join page
    And the visitor entered the obol
    When the visitor dismisses the name prompt
    Then Alice's roster shows "Alice" and the visitor's lost-soul name

  @UI-14b @ui
  Scenario: A remembered name is applied without a prompt
    Given a visitor who took the name "Ann" in another chamber
    And the visitor is on the chamber join page of Alice's chamber
    When the visitor enters the obol
    Then Alice's roster shows "Alice, Ann"
    And the visitor sees no name prompt

  @UI-14b @ui
  Scenario: A taken remembered name falls back to the prompt
    Given a visitor who took the name "Alice" in another chamber
    And the visitor is on the chamber join page of Alice's chamber
    When the visitor enters the obol
    Then the name prompt is visible

  @UI-14d @ui
  Scenario: The name prompt refuses a taken name
    Given a visitor on the chamber join page
    And the visitor entered the obol
    When the visitor answers the name prompt with "Alice"
    Then the name prompt shows a refusal

  @UI-14c @ui
  Scenario: A member renames from the board
    Given a board open for Bob in the same chamber
    When Alice renames on the board to "Ann"
    Then Bob's roster shows "Ann, Bob"

  @UI-15 @ui
  Scenario Outline: A room is drawn by its shape
    Given a <shape> room "Hall" at (100, 100) sized 200 by 120
    Then Alice's render list outlines "Hall" through <vertices>

    Examples:
      | shape    | vertices                                                          |
      | rect     | (100, 100) (300, 100) (300, 220) (100, 220)                       |

  @UI-45 @ui
  Scenario: Grid lines show over a room fill
    Given a rect room "Hall" at (100, 100) sized 80 by 60
    Then Alice's canvas shows grid lines inside "Hall"

  @UI-45 @ui
  Scenario: A POI covers grid lines inside a room
    Given a rect room "Hall" at (100, 100) sized 80 by 60
    And a rect POI "Gate" at (108, 108) sized 4 by 4 with color "#ff0000"
    Then Alice's canvas shows red at the center of "Gate"

  @UI-15 @ui
  Scenario: An ellipse room is inscribed in its box
    Given an ellipse room "Hall" at (100, 100) sized 200 by 120
    Then Alice's render list outlines "Hall" as an ellipse with radii 100 by 60 around (200, 160)

  @UI-13b @UI-31 @poikinds @mapping @ui
  Scenario: An ellipse POI is inscribed in its box
    Given an ellipse POI "Altar" at (100, 100) sized 200 by 120
    Then Alice's render list outlines "Altar" as an ellipse with radii 100 by 60 around (200, 160)

  @UI-15 @ui
  Scenario: A changed shape is redrawn
    Given a rect room "Hall" at (100, 100) sized 200 by 120
    When another member changes the shape of "Hall" to "ellipse"
    Then Alice's render list outlines "Hall" as an ellipse with radii 100 by 60 around (200, 160)

  @UI-15b @ui
  Scenario: A room shows its label
    Given a rect room "Hall" at (100, 100) sized 200 by 120 labelled "Great Hall"
    Then Alice's render list labels "Hall" with "Great Hall"

  @UI-15b @ui
  Scenario: A relabelled room shows its new label
    Given a rect room "Hall" at (100, 100) sized 200 by 120 labelled "Great Hall"
    When another member relabels "Hall" to "Crypt"
    Then Alice's render list labels "Hall" with "Crypt"

  @UI-15b @mapping @ui
  Scenario: A triangle's label sits on its centroid
    Given a poly room "Hall" at (100, 100) sized 200 by 120 with points (0.5, 0) (1, 1) (0, 1) labelled "Peak"
    Then Alice's render list labels "Hall" with "Peak" at (200, 180)

  @UI-15b @mapping @ui
  Scenario: A label whose centroid falls outside the outline sits on the box center
    Given a poly room "Hall" at (100, 100) sized 100 by 100 with points (0, 0) (0.1, 0) (0.1, 0.9) (1, 0.9) (1, 1) (0, 1) labelled "Bend"
    Then Alice's render list labels "Hall" with "Bend" at (150, 150)

  @UI-31 @poikinds @mapping @ui
  Scenario: A polygon POI shows its label below its box
    Given a poly POI "Altar" at (100, 100) sized 200 by 120 with points (0.5, 0) (1, 1) (0, 1) labelled "Altar"
    Then Alice's render list labels "Altar" with "Altar" centered below its box

  @UI-15c @ui
  Scenario: A dropped image is drawn
    When Alice drops a 300 by 200 red image on the canvas
    Then Alice's canvas shows red at the center of the new image

  @UI-15c @ui
  Scenario: Another member sees a dropped image
    Given a board open for Bob in the same chamber
    When Alice drops a 300 by 200 red image on the canvas
    Then Bob's canvas shows red at the center of the new image

  @UI-15c @ui
  Scenario: A stretched image fills its box
    Given Alice uploaded a 300 by 200 red PNG
    And an image "Map" referencing that upload at (40, 40) sized 150 by 25
    Then Alice's canvas shows red 5 units inside each corner of "Map"

  @UI-96 @ui
  Scenario: An animated GIF advances on the canvas
    Given Alice uploaded the infinite 200 ms red-green-blue GIF fixture
    And an image "Motion" referencing that upload at (40, 40) sized 64 by 64
    Then Alice's canvas shows red at the center of "Motion"
    And Alice's canvas shows green at the center of "Motion"
    And Alice's canvas shows blue at the center of "Motion"

  @UI-96 @ui
  Scenario: Each seat starts an independent GIF run
    Given Alice uploaded the finite 1000 ms red-blue GIF fixture
    And an image "Motion" referencing that upload at (40, 40) sized 64 by 64
    Then Alice's canvas shows blue at the center of "Motion"
    When Bob opens the board
    Then Bob's canvas shows red at the center of "Motion"
    And Bob's canvas shows blue at the center of "Motion"
    And Bob sent no op during the gesture

  @UI-96i @ui
  Scenario: A duplicate joins the current GIF run
    Given Alice uploaded the long-first-frame red-green-blue GIF fixture
    And an image "First" referencing that upload at (40, 40) sized 64 by 64
    Then Alice's canvas shows green at the center of "First"
    When Alice adds an image "Echo" at (200, 40) sized 64 by 64 referencing that upload
    Then Alice's canvas shows green at the center of "Echo" within 250 ms
    And Alice's canvas shows green at the center of "First"

  @UI-96i @UI-96e @ui
  Scenario: One visible duplicate keeps a GIF run alive
    Given Alice uploaded the long-first-frame red-green-blue GIF fixture
    And an image "First" referencing that upload at (40, 40) sized 64 by 64
    And an image "Echo" referencing that upload at (200, 40) sized 64 by 64
    Then Alice's canvas shows green at the center of "First"
    And Alice's canvas shows green at the center of "Echo"
    When Alice pans "First" off the board leaving "Echo" on it
    Then Alice's canvas keeps green at the center of "Echo" for 0.5 seconds

  @UI-96b @ui
  Scenario: GIF playback follows decoded frame durations
    Given Alice records decoded GIF frame paints
    And Alice uploaded the unequal-duration red-green-blue GIF fixture
    And an image "Motion" referencing that upload at (40, 40) sized 64 by 64
    Then Alice's canvas shows red at the center of "Motion"
    And Alice's canvas shows green at the center of "Motion"
    And Alice's canvas shows blue at the center of "Motion"
    And Alice's first decoded GIF frame interval is at least 350 ms
    And Alice's second decoded GIF frame interval is at least 750 ms

  @UI-96b @ui
  Scenario: A ten-millisecond GIF frame lasts 100 ms
    Given Alice records decoded GIF frame paints
    And Alice uploaded the 10 ms red-green-blue GIF fixture
    And an image "Motion" referencing that upload at (40, 40) sized 64 by 64
    Then Alice's canvas shows red at the center of "Motion"
    And Alice's canvas shows green at the center of "Motion"
    And Alice's canvas shows blue at the center of "Motion"
    And Alice's second decoded GIF frame is painted at least 75 ms after the first
    And Alice's third decoded GIF frame is painted at least 175 ms after the first

  @UI-96c @ui
  Scenario: A finite GIF rests after its repeats
    Given Alice records decoded GIF frame paints
    And Alice uploaded the finite 100 ms red-green-blue with one repeat GIF fixture
    And an image "Motion" referencing that upload at (40, 40) sized 64 by 64
    Then Alice's decoded GIF frames show two full red-green-blue sequences
    And Alice's canvas keeps blue at the center of "Motion" for 0.5 seconds

  @UI-96d @ui
  Scenario: A single-frame GIF stays still
    Given Alice uploaded the single-frame red GIF fixture
    And an image "Motion" referencing that upload at (40, 40) sized 64 by 64
    Then Alice's canvas shows red at the center of "Motion"
    And Alice's canvas keeps red at the center of "Motion" for 0.5 seconds

  @UI-96e @ui
  Scenario: An off-screen GIF starts a fresh run on return
    Given Alice uploaded the long-first-frame red-green-blue GIF fixture
    And an image "Motion" referencing that upload at (40, 40) sized 64 by 64
    Then Alice's canvas shows green at the center of "Motion"
    When Alice pans "Motion" off the board
    And 0.5 seconds pass
    And Alice pans "Motion" back onto the board
    Then Alice's canvas shows red at the center of "Motion" within 250 ms
    And Alice's canvas keeps red at the center of "Motion" for 0.5 seconds

  @UI-96f @ui
  Scenario: A hidden page resumes the same GIF run
    Given Alice records decoded GIF frame paints
    And Alice uploaded the hidden-page red-green-blue GIF fixture
    And an image "Motion" referencing that upload at (40, 40) sized 64 by 64
    Then Alice's canvas shows red at the center of "Motion"
    When 1500 ms of Alice's first decoded GIF frame has passed
    And Alice hides her document
    And 1 second passes
    And Alice shows her document
    Then Alice's canvas keeps red at the center of "Motion" for 0.8 seconds
    And Alice's canvas shows green at the center of "Motion" within 1400 ms

  @UI-96j @ui
  Scenario: After a paint stall a GIF keeps its cadence
    Given Alice records decoded GIF frame paints
    And Alice uploaded the infinite 200 ms red-green-blue GIF fixture
    And an image "Motion" referencing that upload at (40, 40) sized 64 by 64
    Then Alice's canvas shows red at the center of "Motion"
    When Alice's paints are held
    And 1.5 seconds pass
    And Alice's held paints resume
    Then Alice's decoded GIF frame after her paints resume lasts at least 100 ms

  @UI-96g @ui
  Scenario Outline: GIF animation keeps its static fallback
    Given Alice's GIF decoding fails as "<failure>"
    And Alice uploaded the infinite 200 ms red-green-blue GIF fixture
    And an image "Motion" referencing that upload at (40, 40) sized 64 by 64
    Then Alice's canvas shows red at the center of "Motion"
    And Alice's canvas keeps red at the center of "Motion" for 0.5 seconds

    Examples:
      | failure               |
      | no decoder            |
      | before the first frame |

  @UI-96h @ui
  Scenario: A later GIF decode failure freezes the last frame
    Given Alice's GIF decoding fails as "after the second frame"
    And Alice uploaded the 100 ms red-green-blue GIF fixture
    And an image "Motion" referencing that upload at (40, 40) sized 64 by 64
    Then Alice's canvas shows green at the center of "Motion"
    And Alice's canvas keeps green at the center of "Motion" for 0.5 seconds
    And Alice has no notices

  @UI-39 @UI-13 @ui
  Scenario: An image shows its label below its box
    Given Alice uploaded a 300 by 200 PNG
    And an image "Map" referencing that upload at (100, 100) sized 300 by 200 labelled "Cellar"
    Then Alice's render list labels "Map" with "Cellar" centered below its box

  @UI-39 @ui
  Scenario: A rotated image shows its label below its drawn extent
    Given Alice uploaded a 300 by 200 PNG
    And an image "Map" referencing that upload at (100, 100) sized 300 by 200 with rot 45 labelled "Cellar"
    Then Alice's render list labels "Map" with "Cellar" centered below its drawn extent

  @UI-42b @ui
  Scenario: A group selection opens no note page
    Given a note "A" at (100, 100) sized 80 by 40
    And a note "B" at (300, 100) sized 80 by 40
    When Alice selects "A, B"
    Then no note page is open
    And the popover shows no note text

  @UI-46g @ui
  Scenario: The note popover keeps front, back and delete
    Given a note "Scrap" at (100, 100) sized 80 by 40
    And Alice selected "Scrap"
    Then the popover shows only "front, back, delete"
    And no note page is open

  @UI-7b @ui
  Scenario: The note popover deletes the note
    Given a note "Scrap" at (100, 100) sized 80 by 40
    And Alice selected "Scrap"
    When Alice clicks delete in the popover
    Then "Scrap" is gone from Alice's board

  @UI-42b @ui
  Scenario: Selecting a note opens no page
    Given a note "Scrap" at (100, 100) sized 80 by 40
    And Alice selected "Scrap"
    When Alice presses Del
    Then no note page is open
    And "Scrap" is gone from Alice's board

  @UI-42c @UI-35b @ui
  Scenario: Enter opens the selected note's page
    Given a note "Scrap" at (100, 100) sized 80 by 40
    And Alice selected "Scrap"
    When Alice presses Enter
    Then the note page is open
    And the note page caret is at the end

  @UI-46h @ui
  Scenario: A double-click places the caret in the drawn text
    Given a note "Scrap" at (100, 100) sized 160 by 80 with text:
      """
      HP 12
      AC 14
      """
    When Alice double-clicks the drawn text of "Scrap" at line 2, after 2 characters
    Then the note page caret sits after 2 characters of source line 2

  @UI-46i @ui
  Scenario: The caret skips hidden bold markers
    Given a note "Potion" at (100, 100) sized 220 by 80 with text:
      """
      Potion **2**
      Rope 1
      """
    When Alice double-clicks the drawn text of "Potion" at line 1, after 8 characters
    Then the note page caret sits after 10 characters of source line 1

  @UI-46i @ui
  Scenario: The caret follows a wrapped line
    Given a note "Sheet" at (25, 25) sized 35 by 20 with text "The vault door is barred from within"
    When Alice double-clicks the drawn text of "Sheet" at line 2, after 4 characters
    Then the note page caret sits under drawn line 2 after 4 characters

  @UI-46i @ui
  Scenario: The caret follows a centered heading
    Given a note "Sheet" at (100, 100) sized 220 by 80 with text:
      """
      # ->Stats<-
      HP 12
      """
    When Alice double-clicks the drawn text of "Sheet" at line 1, after 2 characters
    Then the note page caret sits after 6 characters of source line 1

  @UI-4b @ui
  Scenario: Selecting another object closes the note page
    Given a note "A" at (100, 100) sized 80 by 40
    And a note "B" at (300, 100) sized 80 by 40
    And Alice opened "A" for editing
    And Alice typed "hidden door"
    When Alice clicks "B"
    Then Alice sent exactly 1 op during the gesture
    And "A" has text "hidden door" in Alice's model
    And no note page is open

  @UI-4b @UI-46f @ui
  Scenario: Clicking empty board closes the note page
    Given a note "Scrap" at (25, 25) sized 20 by 10
    And Alice opened "Scrap" for editing
    And Alice typed "hidden door"
    When Alice clicks (225, 75) with the select tool
    Then Alice sent exactly 1 op during the gesture
    And "Scrap" has text "hidden door" in Alice's model
    And no note page is open

  @UI-42d @ui
  Scenario: Esc closes the note page and keeps the note selected
    Given a note "Scrap" at (100, 100) sized 80 by 40
    And Alice opened "Scrap" for editing
    And Alice typed "hidden door"
    When Alice presses Esc
    Then the selection is "Scrap"
    And no note page is open
    And the board has keyboard focus

  @UI-24b @UI-4 @ui
  Scenario: A placed note's page takes the focus
    When Alice clicks (100, 100) with the note tool
    Then the selection is the new note
    And the note page is open
    And the note page caret is at the end

  @UI-42e @ui
  Scenario: Another member's edit leaves the text being typed alone
    Given a note "Scrap" at (100, 100) sized 80 by 40 with text "old"
    And Alice opened "Scrap" for editing
    And Alice typed " mine"
    When another member changes the text of "Scrap" to "theirs"
    Then the note page field holds "old mine"

  @UI-42e @ui
  Scenario: The edit being typed wins over another member's
    Given a note "Scrap" at (100, 100) sized 80 by 40 with text "old"
    And Alice opened "Scrap" for editing
    And Alice typed " mine"
    And another member changed the text of "Scrap" to "theirs"
    When Alice finishes editing
    Then "Scrap" has text "old mine" in Alice's model

  @UI-42g @ui
  Scenario: A note deleted during an edit sends nothing
    Given a note "Scrap" at (100, 100) sized 80 by 40
    And Alice opened "Scrap" for editing
    And Alice typed "hidden door"
    When another member deletes "Scrap"
    Then Alice sent no op during the gesture
    And no note page is open

  @UI-41 @UI-41c @UI-46d @ui
  Scenario: The page header's wrap checkbox turns wrapping off
    Given a note "Scrap" at (100, 100) sized 80 by 40
    And Alice opened "Scrap" for editing
    When Alice unchecks wrap in the note page header
    Then Alice sent exactly 1 op during the gesture
    And "Scrap" has wrap off in Alice's model
    And the note page is open

  @UI-41b @ui
  Scenario: The note tool places a wrapping note
    When Alice clicks (100, 100) with the note tool
    Then the new note has wrap on in Alice's model

  @UI-46f @ui
  Scenario: Header clicks do not end the text edit
    Given a note "Scrap" at (25, 25) sized 20 by 10 with text "old"
    And Alice opened "Scrap" for editing
    And Alice typed " mine"
    When Alice unchecks wrap in the note page header
    Then the note page is open
    And the note page field holds "old mine"
    When Alice clicks (225, 75) with the select tool
    Then Alice sent exactly 2 ops during the gesture
    And "Scrap" has text "old mine" in Alice's model
    And no note page is open

  @UI-46n @UI-41 @UI-46f @ui
  Scenario: Clicking the wrap label keeps the note text
    Given a note "Scrap" at (100, 100) sized 80 by 40 with text "old"
    And Alice opened "Scrap" for editing
    And Alice typed " mine"
    When Alice clicks the wrap label in the note page header
    Then the note editor is open
    And the note page field holds "old mine"
    And "Scrap" has wrap off in Alice's model
    And Alice sent exactly 1 op during the gesture

  @UI-46d @UI-46j @ui
  Scenario: The page header has only the note controls
    Given a note "Scrap" at (100, 100) sized 80 by 40
    When Alice double-clicks "Scrap"
    Then the note page header offers "wrap, close" at its right
    And the note page header has no title

  @UI-46e @ui
  Scenario: The close button ends editing and keeps the note selected
    Given a note "Scrap" at (100, 100) sized 80 by 40
    And Alice opened "Scrap" for editing
    And Alice typed "hidden door"
    When Alice closes the note page
    Then Alice sent exactly 1 op during the gesture
    And "Scrap" has text "hidden door" in Alice's model
    And no note page is open
    And the selection is "Scrap"

  @UI-1 @ui
  Scenario: The toolbar has no paintbrush control
    Then Alice's toolbar has no paintbrush button

  @UI-13 @mapping @ui
  Scenario Outline: The test seam exposes the mapping hooks
    Then window.__vtt exposes <member>

    Examples:
      | member      |
      | drawing     |
      | sizeReadout |
      | beckons     |

  @UI-16 @curves @mapping @ui
  Scenario: Dragging with the line tool draws a line
    When Alice drags with the line tool from (10, 10) to (100, 60)
    Then Alice sent exactly 1 op during the gesture
    And the new line has no bends in Alice's model
    And the new line's ends are at (10, 10) and (100, 60)

  @UI-16 @UI-16c @curves @mapping @ui
  Scenario: A near-straight drag draws a line without bends
    When Alice drags with the line tool through (30, 30), (42.5, 31), (55, 30), (67.5, 29), and (80, 30)
    Then the new line has no bends in Alice's model
    And the new line's ends are at (30, 30) and (80, 30)

  @UI-16 @UI-16d @curves @mapping @ui
  Scenario: A curved drag draws a line through bends
    When Alice drags with the line tool through (30, 70), (42.5, 47), (55, 40), (67.5, 47), and (80, 70)
    Then the new line has bends in Alice's model
    And Alice's render list draws the new line within 8 screen pixels of the stroke

  @UI-16e @curves @mapping @ui
  Scenario: A drag that starts and ends on one room adds no line
    Given a rect room "Hall" at (40, 40) sized 80 by 40
    When Alice drags with the line tool through (60, 60), (80, 140), and (100, 60)
    Then Alice sent no op during the gesture

  @UI-17 @curves @mapping @ui
  Scenario: A line is drawn through its bends as a curve
    Given a line "Rope" from (100, 100) to (300, 100) bending at (200, 160)
    Then Alice's render list draws "Rope" as a curve through (100, 100) (200, 160) (300, 100)

  @UI-17 @curves @mapping @ui
  Scenario: A line is drawn through several bends in order
    Given a line "Rope" from (100, 100) to (400, 100) bending at (175, 50) (325, 150)
    Then Alice's render list draws "Rope" as a curve through (100, 100) (175, 50) (325, 150) (400, 100)

  @UI-17 @UI-17d @UI-17e @curves @mapping @ui
  Scenario: A line between rooms runs from outline to outline
    Given a rect room "A" at (100, 100) sized 40 by 20
    And a rect room "B" at (300, 100) sized 40 by 20
    And a straight line "Rope" from "A" to "B"
    Then Alice's render list draws "Rope" through (140, 110) (300, 110)

  @UI-17 @LINE-3b @curves @mapping @ui
  Scenario: A line is redrawn when its room moves
    Given a rect room "A" at (100, 100) sized 40 by 20
    And a rect room "B" at (300, 100) sized 40 by 20
    And a straight line "Rope" from "A" to "B"
    When another member moves "B" to (300, 300)
    Then Alice's render list draws "Rope" through (130, 120) (310, 300)

  @UI-17d @mapping @ui
  Scenario: A line without bends is one segment
    Given a straight line "Rope" from (100, 100) to (200, 160)
    Then Alice's render list draws "Rope" through (100, 100) (200, 160)

  @UI-17d @UI-17e @mapping @ui
  Scenario: A line without bends stops at its room's outline
    Given a rect room "A" at (100, 100) sized 40 by 20
    And a straight line "Rope" from (300, 210) to "A"
    Then Alice's render list draws "Rope" through (300, 210) (138, 120)

  @UI-17e @mapping @ui
  Scenario: A line stops at an ellipse's drawn outline
    Given an ellipse room "Pool" at (100, 100) sized 40 by 40
    And a straight line "Rope" from (300, 300) to "Pool"
    Then Alice's render list draws "Rope" through (300, 300) (134.142, 134.142)

  @UI-17e @poikinds @mapping @ui
  Scenario: A line stops at an ellipse POI's drawn outline
    Given an ellipse POI "Pool" at (100, 100) sized 40 by 40
    And a straight line "Rope" from (300, 300) to "Pool"
    Then Alice's render list draws "Rope" through (300, 300) (134.142, 134.142)

  @UI-53 @curves @mapping @ui
  Scenario: Dragging a bend handle moves the bend
    Given a line "Rope" from (40, 40) to (140, 40) bending at (90, 60)
    And Alice selected "Rope"
    When Alice drags the bend of "Rope" at (90, 60) to (90, 80)
    Then Alice sent exactly 1 op during the gesture
    And "Rope" has bends at (90, 80) in Alice's model

  @UI-53 @UI-8b @curves @mapping @ui
  Scenario: A dragged bend keeps its exact position
    Given a line "Rope" from (40, 40) to (140, 40) bending at (90, 60)
    And Alice selected "Rope"
    When Alice drags the bend of "Rope" at (90, 60) to (93, 87)
    Then "Rope" has bends at (93, 87) in Alice's model

  @UI-53 @UNDO-3 @curves @mapping @ui
  Scenario: Undoing a bend drag restores the bend
    Given a line "Rope" from (40, 40) to (140, 40) bending at (90, 60)
    And Alice selected "Rope"
    And Alice dragged the bend of "Rope" at (90, 60) to (90, 80)
    When Alice presses Ctrl+Z
    Then "Rope" has bends at (90, 60) in Alice's model

  @UI-54 @curves @mapping @ui
  Scenario: Dragging a span handle inserts a bend
    Given a straight line "Rope" from (100, 100) to (300, 100)
    And Alice selected "Rope"
    When Alice drags the span handle of "Rope" at (200, 100) to (200, 160)
    Then Alice sent exactly 1 op during the gesture
    And "Rope" has bends at (200, 160) in Alice's model

  @UI-54 @curves @mapping @ui
  Scenario: A span handle inserts the bend between its knots
    Given a line "Rope" from (100, 100) to (300, 100) bending at (200, 150)
    And Alice selected "Rope"
    When Alice drags the span handle of "Rope" nearest (250, 125) to (260, 60)
    Then "Rope" has bends at (200, 150) (260, 60) in Alice's model

  @UI-54 @curves @mapping @ui
  Scenario: A line with 32 bends takes no more
    Given a line "Rope" from (20, 40) to (230, 40) with 32 bends
    And Alice selected "Rope"
    When Alice drags from the middle of the first span of "Rope" to (40, 120)
    Then Alice sent no op giving "Rope" more than 32 bends

  @UI-55 @curves @mapping @ui
  Scenario: Double-clicking a bend handle removes the bend
    Given a line "Rope" from (100, 100) to (300, 100) bending at (200, 150)
    And Alice selected "Rope"
    When Alice double-clicks the bend of "Rope" at (200, 150)
    Then Alice sent exactly 1 op during the gesture
    And "Rope" has no bends in Alice's model

  @UI-37g @curves @mapping @ui
  Scenario: Dragging a fully attached line moves its bends
    Given a note "A" at (30, 30) sized 20 by 20
    And a note "B" at (150, 30) sized 20 by 20
    And a line "Rope" from "A" to "B" bending at (100, 80)
    When Alice drags "Rope" by (13, 27)
    Then Alice sent exactly 1 op during the gesture
    And "Rope" has bends at (113, 107) in Alice's model

  @UI-37g @curves @mapping @ui
  Scenario: Dragging a line with a free end carries its bends
    Given a line "Rope" from (100, 100) to (300, 100) bending at (200, 160)
    When Alice drags "Rope" by (50, 50)
    Then the first end of "Rope" is Free at (150, 150) in Alice's model
    And "Rope" has bends at (250, 210) in Alice's model

  @UI-37e @UI-37g @curves @mapping @ui
  Scenario: A group move carries a fully attached line's bends
    Given a note "A" at (30, 30) sized 20 by 20
    And a note "B" at (150, 30) sized 20 by 20
    And a line "Rope" from "A" to "B" bending at (100, 80)
    And Alice selected "A, B, Rope"
    When Alice drags "A" so its anchor lands at (30, 100)
    Then Alice's last op sent is a batch of 3 updates
    And "Rope" has bends at (100, 150) in Alice's model

  @UI-48 @curves @mapping @ui
  Scenario: A duplicated line keeps its bends beside the original
    Given a line "Rope" from (100, 100) to (300, 100) bending at (200, 160)
    And Alice selected "Rope"
    When Alice presses Ctrl+D
    Then the new line has bends at (210, 170) in Alice's model

  @UI-36 @curves @mapping @ui
  Scenario: A curved line inside the rectangle is selected
    Given a line "Rope" from (40, 40) to (140, 40) bending at (90, 90)
    When Alice drags from (30, 30) to (150, 105)
    Then the selection is "Rope"

  @UI-36 @curves @mapping @ui
  Scenario: A curved line whose bow leaves the rectangle stays unselected
    Given a line "Rope" from (100, 100) to (300, 100) bending at (200, 200)
    When Alice drags from (80, 80) to (320, 150)
    Then nothing is selected

  @UI-56 @curves @mapping @ui
  Scenario: The weight picker changes a line's weight
    Given a straight line "Rope" from (10, 10) to (100, 60)
    And Alice selected "Rope"
    When Alice picks weight "bold" in the popover
    Then Alice sent exactly 1 op during the gesture
    And "Rope" has weight "bold" in Alice's model

  @UI-56 @curves @mapping @ui
  Scenario: The weight picker offers three weights
    Given a straight line "Rope" from (10, 10) to (100, 60)
    And Alice selected "Rope"
    Then the weight picker offers "hair, fine, bold"

  @UI-57 @curves @mapping @ui
  Scenario: The dash picker changes a line's dash
    Given a straight line "Rope" from (10, 10) to (100, 60)
    And Alice selected "Rope"
    When Alice picks dash "dotted" in the popover
    Then Alice sent exactly 1 op during the gesture
    And "Rope" has dash "dotted" in Alice's model

  @UI-57 @curves @mapping @ui
  Scenario: The dash picker offers three dashes
    Given a straight line "Rope" from (10, 10) to (100, 60)
    And Alice selected "Rope"
    Then the dash picker offers "solid, dashed, dotted"

  @UI-79 @decorations @mapping @ui
  Scenario: The double checkbox decorates a selected line
    Given a straight line "Rope" from (10, 10) to (100, 60)
    And Alice selected "Rope"
    When Alice ticks "double" in the popover
    Then Alice sent exactly 1 op during the gesture
    And "Rope" has decorations "double" in Alice's model

  @UI-79 @decorations @mapping @ui
  Scenario: The crossed checkbox removes a line's decoration
    Given a straight line "Rope" from (10, 10) to (100, 60) with decorations "double, crossed"
    And Alice selected "Rope"
    When Alice unticks "crossed" in the popover
    Then Alice sent exactly 1 op during the gesture
    And "Rope" has decorations "double" in Alice's model

  @UI-79 @decorations @mapping @ui
  Scenario Outline: The popover of a selected line shows its decorations
    Given a straight line "Rope" from (10, 10) to (100, 60) with decorations "crossed"
    When Alice selects "Rope"
    Then the popover shows <option> <value>

    Examples:
      | option  | value |
      | double  | "off" |
      | crossed | "on"  |

  @UI-58 @curves @mapping @ui
  Scenario: The color input changes a line's color
    Given a straight line "Rope" from (10, 10) to (100, 60)
    And Alice selected "Rope"
    When Alice picks the color "#aa0000" in the popover
    Then Alice sent exactly 1 op during the gesture
    And "Rope" has color "#aa0000" in Alice's model

  @UI-47e @UI-58 @curves @mapping @ui
  Scenario: A selected line's swatch row offers line inks
    Given a straight line "Rope" from (10, 10) to (100, 60)
    And Alice selected "Rope"
    Then Alice's swatches are the line inks

  @UI-47c @UI-47e @curves @mapping @ui
  Scenario: A color committed for a line leads its swatch row
    Given a straight line "Rope" from (10, 10) to (100, 60)
    And Alice selected "Rope"
    When Alice picks the color "#aa0000" in the popover
    Then Alice's swatches are "#aa0000" followed by line inks

  @UI-22e @curves @mapping @ui
  Scenario: A color committed for a line stays out of POI swatches
    Given a straight line "Rope" from (10, 10) to (100, 60)
    And a POI "Altar" at (150, 120) sized 10 by 10
    And Alice selected "Rope"
    And Alice picked the color "#aa0000" in the popover
    When Alice clicks "Altar"
    Then Alice's swatches are the pastel swatches

  @UI-22e @curves @mapping @ui
  Scenario: A color committed for a POI stays out of line swatches
    Given a straight line "Rope" from (10, 10) to (100, 60)
    And a POI "Altar" at (150, 120) sized 10 by 10
    And Alice selected "Altar"
    And Alice picked the fill color "#aa0000" in the popover
    When Alice clicks "Rope"
    Then Alice's swatches are the line inks

  @UI-22d @UI-59 @curves @mapping @ui
  Scenario: The default swatch restores a line's default color
    Given a straight line "Rope" from (10, 10) to (100, 60)
    And Alice selected "Rope"
    And Alice picked the color "#aa0000" in the popover
    When Alice clicks the default color swatch
    Then "Rope" has color "#4a4036" in Alice's model

  @UI-22 @UI-47c @mapping @ui
  Scenario: A committed color joins the swatches
    Given a POI "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    When Alice picks the fill color "#aa0000" in the popover
    Then Alice's swatches are "#aa0000" followed by pastel swatches

  @UI-47 @UI-47d @UI-22b @ui
  Scenario: An untouched chamber offers pastel swatches
    Given Alice selected the room tool
    Then Alice's swatches are the pastel swatches

  @UI-47b @UI-22b @ui
  Scenario: Clicking a pastel swatch keeps its place
    Given a POI "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    And Alice picked the fill colors "#111111, #222222" in the popover
    When Alice clicks the swatch "#edbbbb"
    Then Alice's swatches are "#222222, #111111" followed by pastel swatches

  @UI-47b @ui
  Scenario: Typing a pastel color keeps its place
    Given a POI "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    When Alice picks the fill color "#bbcfed" in the popover
    Then Alice's swatches are the pastel swatches

  @UI-47b @mapping @ui
  Scenario: A recommitted color keeps its place
    Given a POI "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    And Alice picked the fill colors "#111111, #222222, #333333" in the popover
    When Alice picks the fill color "#111111" in the popover
    Then Alice's swatches are "#333333, #222222, #111111" followed by pastel swatches

  @UI-22 @mapping @ui
  Scenario: Recent colors keep the latest 16
    Given a POI "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    When Alice picks 17 distinct fill colors in the popover
    Then Alice's recent colors are the last 16 picked, newest first

  @UI-22b @mapping @ui
  Scenario: A swatch applies its color in one click
    Given a POI "Altar" at (100, 100) sized 20 by 20
    And a POI "Stone" at (200, 100) sized 20 by 20
    And Alice selected "Altar"
    And Alice picked the fill color "#aa0000" in the popover
    And Alice selected "Stone"
    When Alice clicks the swatch "#aa0000"
    Then Alice sent exactly 1 op during the gesture
    And "Stone" has color "#aa0000" in Alice's model

  @UI-22c @mapping @ui
  Scenario: Recent colors survive a reload
    Given a POI "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    And Alice picked the fill color "#aa0000" in the popover
    When Alice reloads the page
    And Alice clicks "Altar"
    Then Alice's swatches are "#aa0000" followed by pastel swatches

  @UI-22c @UI-47d @mapping @ui
  Scenario: Another chamber keeps its own recent colors
    Given Alice picked the fill color "#aa0000" in another chamber
    And a POI "Altar" at (100, 100) sized 20 by 20
    When Alice clicks "Altar"
    Then Alice's swatches are the pastel swatches

  @UI-22d @mapping @ui
  Scenario: The default swatch restores a kind's default color
    Given a POI "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    And Alice picked the fill color "#aa0000" in the popover
    When Alice clicks the default color swatch
    Then "Altar" has color "#c9a66b" in Alice's model

  @UI-24g @mapping @ui
  Scenario: Placing a room returns to the select tool
    When Alice drags a box with the room tool from (100, 100) to (200, 160)
    Then the select tool is active

  @UI-24g @ui
  Scenario: Drawing a frame returns to the select tool
    When Alice drags a box with the frame tool from (100, 100) to (200, 160)
    Then the select tool is active

  @UI-24g @mapping @ui
  Scenario: Placing a POI returns to the select tool
    When Alice clicks (150, 150) with the POI tool
    Then the select tool is active

  @UI-24g @ui
  Scenario Outline: Placing an object by a click returns to the select tool
    When Alice clicks (150, 150) with the <tool> tool
    Then the select tool is active

    Examples:
      | tool |
      | note |
      | hex  |

  @UI-24g @mapping @ui
  Scenario: Finishing a polygon returns to the select tool
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (40, 40), (140, 40), and (90, 140) with the room tool
    And Alice presses Enter
    Then the select tool is active

  @UI-24g @mapping @ui
  Scenario: Abandoning a polygon keeps the room tool
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (100, 100) and (200, 100) with the room tool
    And Alice presses Esc
    Then the room tool is active

  @UI-24g @mapping @ui
  Scenario: A click with the line tool that adds nothing keeps the line tool
    When Alice clicks (150, 120) with the line tool
    Then the line tool is active

  @UI-24g @mapping @ui
  Scenario: A just-placed room moves with a drag
    Given Alice dragged a box with the room tool from (40, 40) to (100, 80)
    When Alice drags from (70, 60) to (120, 110)
    Then Alice sent exactly 1 op during the gesture
    And the new room is at (90, 90) in Alice's model

  @UI-24h @mapping @ui
  Scenario Outline: A click that selects with a placing tool returns to the select tool
    Given a note "A" at (10, 10) sized 40 by 40
    When Alice clicks "A" with the <tool> tool
    Then the selection is "A"
    And the select tool is active

    Examples:
      | tool  |
      | room  |
      | note  |
      | line  |

  @UI-24h @mapping @ui
  Scenario: A click on a POI with the POI tool returns to the select tool
    Given a POI "Gate" at (100, 100) sized 10 by 10
    When Alice clicks "Gate" with the POI tool
    Then the select tool is active

  @UI-24j @mapping @ui
  Scenario: A room drawn with Shift held keeps the room tool
    When Alice drags a box with the room tool from (100, 100) to (200, 160) holding Shift
    Then the room tool is active

  @UI-24j @mapping @ui
  Scenario: A POI placed with Shift held keeps the POI tool
    When Alice shift-clicks (150, 150) with the POI tool
    Then Alice's model contains a POI at (147.5, 147.5) sized 5 by 5
    And the POI tool is active

  @UI-24j @mapping @ui
  Scenario: A polygon finished with Shift held keeps the room tool
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (40, 40), (140, 40), and (90, 140) with the room tool
    And Alice presses Shift+Enter
    Then the room tool is active

  @UI-24j @mapping @ui
  Scenario: A shift-click that selects with a placing tool keeps the tool
    Given a note "A" at (10, 10) sized 40 by 40
    When Alice shift-clicks "A" with the room tool
    Then the selection is "A"
    And the room tool is active

  @UI-24b @mapping @ui
  Scenario: A placed room becomes the selection
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    When Alice drags a box with the room tool from (100, 100) to (200, 160)
    Then the selection is the new room

  @UI-97b @ui
  Scenario: A click placement replaces the selection
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice selected the room tool
    When Alice clicks (150, 150) with the room tool
    Then the selection is the new room

  @UI-24b @mapping @ui
  Scenario: A drawn line becomes the selection
    When Alice drags with the line tool from (10, 10) to (50, 60)
    Then the selection is the new line

  @UI-24c @mapping @ui
  Scenario: A plain click with the room tool selects an object
    Given a note "A" at (10, 10) sized 40 by 40
    When Alice clicks "A" with the room tool
    Then the selection is "A"
    And Alice sent no op during the gesture

  @UI-24c @UI-27c @mapping @ui
  Scenario: A click on an object while drawing a polygon adds a vertex
    Given a note "A" at (150, 150) sized 40 by 40
    And Alice selected the room tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (100, 100), (200, 100), and (170, 170) with the room tool
    Then Alice is drawing a polygon through (100, 100) (200, 100) (170, 170)
    And nothing is selected

  @UI-24c @mapping @ui
  Scenario: A room-tool click inside a room selects the room
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    When Alice clicks (150, 150) with the room tool
    Then the selection is "Hall"
    And Alice sent no op during the gesture

  @UI-24d @mapping @ui
  Scenario: A click on a note with the note tool selects it
    Given a note "A" at (10, 10) sized 40 by 40
    When Alice clicks "A" with the note tool
    Then the selection is "A"
    And Alice sent no op during the gesture

  @UI-24e @mapping @ui
  Scenario: A click on a line with the line tool selects it
    Given a line "Rope" from (100, 120) to (200, 120)
    When Alice clicks "Rope" with the line tool
    Then the selection is "Rope"
    And Alice sent no op during the gesture

  @UI-24e @mapping @ui
  Scenario: A click on a room with the line tool selects it
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    When Alice clicks "Hall" with the line tool
    Then the selection is "Hall"
    And Alice sent no op during the gesture

  @UI-24e @mapping @ui
  Scenario: A click on empty board with the line tool adds nothing
    When Alice clicks (150, 120) with the line tool
    Then Alice sent no op during the gesture
    And nothing is selected

  @UI-24f @mapping @ui
  Scenario: Shift-click with a placing tool extends the selection
    Given a note "A" at (10, 10) sized 40 by 40
    And a note "B" at (100, 10) sized 40 by 40
    And Alice selected "A"
    When Alice shift-clicks "B" with the room tool
    Then the selection is "A, B"

  @UI-24f @mapping @ui
  Scenario: Shift-click with the line tool extends the selection
    Given a line "Rope" from (100, 120) to (200, 120)
    And a line "Cord" from (100, 150) to (200, 150)
    And Alice selected "Rope"
    When Alice shift-clicks "Cord" with the line tool
    Then the selection is "Rope, Cord"

  @UI-24f @mapping @ui
  Scenario: Shift-click with the POI tool extends the selection
    Given a POI "Gate" at (100, 100) sized 10 by 10
    And a POI "Well" at (200, 100) sized 10 by 10
    And Alice selected "Gate"
    When Alice shift-clicks "Well" with the POI tool
    Then the selection is "Gate, Well"

  @UI-25 @mapping @ui
  Scenario: Drawing a room shows its size
    When Alice holds a box with the room tool from (100, 100) to (140, 130) without releasing
    Then Alice's size readout shows "4 × 3 sq"

  @UI-25 @ui
  Scenario: Drawing a frame shows its size
    When Alice holds a box with the frame tool from (100, 100) to (160, 140) without releasing
    Then Alice's size readout shows "6 × 4 sq"

  @UI-25b @mapping @ui
  Scenario: Resizing a POI shows its size
    Given a POI "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    When Alice holds the bottom-right handle of "Altar" at (160, 150) without releasing
    Then Alice's size readout shows "6 × 5 sq"

  @UI-25b @ui
  Scenario: Resizing an image shows its size
    Given Alice uploaded a 400 by 200 PNG
    And an image "Map" referencing that upload at (100, 100) sized 100 by 50
    And Alice selected "Map"
    When Alice holds the bottom-right handle of "Map" at (178, 130) without releasing
    Then Alice's size readout shows "8 × 4 sq"

  @UI-25b @ui
  Scenario: Resizing a note shows its size
    Given a note "Scrap" at (100, 100) sized 40 by 20
    And Alice selected "Scrap"
    When Alice holds the bottom-right handle of "Scrap" at (163, 147) without releasing
    Then Alice's size readout shows "6 × 5 sq"

  @UI-25c @mapping @ui
  Scenario: The readout shows the snapped size
    When Alice holds a box with the room tool from (100, 100) to (143, 127) without releasing
    Then Alice's size readout shows "4 × 3 sq"

  @UI-25 @UI-8c @poikinds @mapping @ui
  Scenario: Drawing a POI shows its half-grid size
    When Alice holds a box with the POI tool from (100, 100) to (143, 127) without releasing
    Then Alice's size readout shows "4.5 × 2.5 sq"

  @UI-25c @mapping @ui
  Scenario: An unsnapped size is rounded to the shown precision
    Given Alice turned snapping off
    When Alice holds a box with the room tool from (100, 100) to (143.6875, 127.125) without releasing
    Then Alice's size readout shows "4.37 × 2.71 sq"

  @UI-25d @mapping @ui
  Scenario: The readout clears on release
    When Alice holds a box with the room tool from (100, 100) to (140, 130) without releasing
    And Alice releases the mouse
    Then Alice shows no size readout

  @UI-26 @mapping @ui
  Scenario: The POI tool places a POI centered on the click
    Given Alice turned snapping off
    When Alice clicks (133, 147) with the POI tool
    Then Alice's model contains a POI at (130.5, 144.5) sized 5 by 5

  @UI-26 @UI-8c @poikinds @mapping @ui
  Scenario: A placed POI centers on the nearest half-grid intersection
    When Alice clicks (133, 147) with the POI tool
    Then Alice's model contains a POI at (132.5, 142.5) sized 5 by 5

  @UI-26 @poikinds @mapping @ui
  Scenario: A placed POI is half a square
    When Alice clicks (133, 147) with the POI tool
    Then Alice's model contains a POI at (132.5, 142.5) sized 5 by 5

  @UI-26h @UI-8c @poikinds @mapping @ui
  Scenario: The POI tool set to point places a point
    Given Alice selected the POI tool
    And Alice picked shape "point" in the popover
    When Alice clicks (133, 147) with the POI tool
    Then Alice's model contains a point POI at (135, 145)

  @UI-26h @ROOM-3 @poikinds @mapping @ui
  Scenario: A point placed inside a room belongs to it
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    And Alice selected the POI tool
    And Alice picked shape "point" in the popover
    When Alice clicks (150, 150) with the POI tool
    Then the new POI is a child of "Hall" in Alice's model

  @UI-26b @UI-27 @poikinds @mapping @ui
  Scenario: The POI tool set to polygon starts a polygon inside a room
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    And Alice selected the POI tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (120, 120) and (180, 120) with the POI tool
    Then Alice is drawing a polygon through (120, 120) (180, 120)
    And Alice sent no op during the gesture

  @UI-26 @UI-26b @ROOM-3 @mapping @ui
  Scenario: A click inside a room places a POI in it
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    When Alice clicks (150, 150) with the POI tool
    Then the new POI is a child of "Hall" in Alice's model

  @UI-26b @mapping @ui
  Scenario: A click on a POI with the POI tool selects it
    Given a POI "Gate" at (100, 100) sized 10 by 10
    When Alice clicks "Gate" with the POI tool
    Then the selection is "Gate"
    And Alice sent no op during the gesture

  @UI-24b @UI-26 @mapping @ui
  Scenario: A placed POI becomes the selection
    When Alice clicks (150, 150) with the POI tool
    Then the selection is the new POI

  @UI-26c @UI-26d @poikinds @mapping @ui
  Scenario Outline: A POI placed near a wall lands on the wall
    Given a rect room "Hall" at (103, 100) sized 100 by 100
    And Alice selected the POI tool
    And Alice picked shape "<shape>" in the popover
    When Alice clicks (106, 147) with the POI tool
    Then Alice's render list has the center of the new POI at (103, 145)
    And the new POI is a child of "Hall" in Alice's model

    Examples:
      | shape   |
      | rect    |
      | ellipse |

  @UI-26c @UI-26d @mapping @ui
  Scenario: A POI placed just outside a room lands on its wall
    Given a rect room "Hall" at (103, 100) sized 100 by 100
    When Alice clicks (100, 152) with the POI tool
    Then Alice's render list has the center of the new POI at (103, 150)
    And the new POI is a child of "Hall" in Alice's model

  @UI-26c @mapping @ui
  Scenario: A POI placed beyond 0.4 of a square from a wall snaps to the grid
    Given a rect room "Hall" at (103.5, 100) sized 100 by 100
    When Alice clicks (108, 150) with the POI tool
    Then Alice's render list has the center of the new POI at (110, 150)

  @UI-26c @mapping @ui
  Scenario: A POI in the cell beside a wall stays on the grid
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    When Alice clicks (110, 150) with the POI tool
    Then Alice's render list has the center of the new POI at (110, 150)

  @UI-26c @poikinds @mapping @ui
  Scenario: A POI placed beyond one square of every wall snaps to the half-grid
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    When Alice clicks (133, 147) with the POI tool
    Then Alice's render list has the center of the new POI at (135, 145)

  @UI-26c @UI-26h @poikinds @mapping @ui
  Scenario: A point placed near a wall lands on the wall
    Given a rect room "Hall" at (103, 100) sized 100 by 100
    And Alice selected the POI tool
    And Alice picked shape "point" in the popover
    When Alice clicks (106, 147) with the POI tool
    Then Alice's render list has the center of the new POI at (103, 145)
    And the new POI is a child of "Hall" in Alice's model

  @UI-26c @poikinds @mapping @ui
  Scenario: A dragged POI lands on the nearest wall
    Given a rect room "Hall" at (100, 100) sized 103 by 100
    And a POI "Gate" at (140, 140) sized 10 by 10
    When Alice drags "Gate" so its center lands at (200, 163)
    Then Alice's render list has the center of "Gate" at (203, 165)
    And "Gate" is a child of "Hall" in Alice's model

  @UI-26c @mapping @ui
  Scenario: The nearest of two rooms takes the POI
    Given a rect room "Hall" at (100, 100) sized 101 by 100
    And a rect room "Cell" at (206, 100) sized 100 by 100
    When Alice clicks (204, 150) with the POI tool
    Then Alice's render list has the center of the new POI at (206, 150)
    And the new POI is a child of "Cell" in Alice's model

  @UI-26c @mapping @ui
  Scenario: Between two equally near rooms the topmost takes the POI
    Given a rect room "Hall" at (107, 100) sized 100 by 100
    And a rect room "Cell" at (213, 100) sized 100 by 100
    When Alice clicks (210, 150) with the POI tool
    Then Alice's render list has the center of the new POI at (213, 150)
    And the new POI is a child of "Cell" in Alice's model

  @UI-26c @mapping @ui
  Scenario: Between two equally near rooms the room clicked inside takes the POI
    Given a rect room "Hall" at (40, 40) sized 153 by 120
    And a rect room "Closet" at (147, 100) sized 40 by 40
    When Alice clicks (190, 120) with the POI tool
    Then Alice's render list has the center of the new POI at (193, 120)
    And the new POI is a child of "Hall" in Alice's model

  @UI-26g @mapping @ui
  Scenario: A POI placed on a shared wall belongs to the room it was aimed at
    Given a rect room "Hall" at (100, 100) sized 103 by 100
    And a rect room "Closet" at (203, 130) sized 40 by 40
    When Alice clicks (200, 150) with the POI tool
    Then Alice's render list has the center of the new POI at (203, 150)
    And the new POI is a child of "Hall" in Alice's model

  @UI-26g @mapping @ui
  Scenario: A POI dropped on a shared wall belongs to the room it was aimed at
    Given a rect room "Hall" at (100, 100) sized 103 by 100
    And a rect room "Closet" at (203, 130) sized 40 by 40
    And a POI "Gate" at (140, 140) sized 10 by 10
    When Alice drags "Gate" so its center lands at (200, 150)
    Then Alice's render list has the center of "Gate" at (203, 150)
    And "Gate" is a child of "Hall" in Alice's model

  @UI-26c @mapping @ui
  Scenario: With snapping off a POI does not snap to a wall
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    And Alice turned snapping off
    When Alice clicks (104, 147) with the POI tool
    Then Alice's render list has the center of the new POI at (104, 147)

  @UI-26d @mapping @ui
  Scenario: A POI near an ellipse room lands on its outline
    Given an ellipse room "Tower" at (97, 97) sized 106 by 106
    When Alice clicks (189, 117) with the POI tool
    Then Alice's render list has the center of the new POI at (189.89, 115.1)
    And the new POI is a child of "Tower" in Alice's model

  @UI-26e @poikinds @mapping @ui
  Scenario: A POI does not snap to another POI's outline
    Given a POI "Crate" at (103, 100) sized 100 by 100
    When Alice clicks (100, 152) with the POI tool
    Then Alice's render list has the center of the new POI at (100, 150)

  @UI-26e @poikinds @mapping @ui
  Scenario: A polygon POI does not snap to a wall
    Given a rect room "Hall" at (103, 100) sized 100 by 100
    And a poly POI "Spire" at (140, 140) sized 10 by 10 with points (0.5, 0) (1, 1) (0, 1)
    When Alice drags "Spire" so its center lands at (106, 147)
    Then Alice's render list has the center of "Spire" at (105, 145)

  @UI-26f @mapping @ui
  Scenario: A dragged POI shows where it will land on a wall
    Given a rect room "Hall" at (100, 100) sized 103 by 100
    And a POI "Gate" at (140, 140) sized 10 by 10
    When Alice holds "Gate" so its center is at (200, 163) without releasing
    Then Alice's render list has the center of "Gate" at (203, 165)
    And Alice sent no op during the gesture

  @UI-27 @mapping @ui
  Scenario: Clicks with the room tool set to polygon draw a polygon
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (100, 100) and (200, 100) with the room tool
    Then Alice is drawing a polygon through (100, 100) (200, 100)
    And Alice sent no op during the gesture

  @UI-27b @mapping @ui
  Scenario: Enter finishes a polygon
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (40, 40), (140, 40), and (90, 140) with the room tool
    And Alice presses Enter
    Then Alice sent exactly 1 op during the gesture
    And Alice's render list outlines the new room through (40, 40) (140, 40) (90, 140)

  @UI-27b @poikinds @mapping @ui
  Scenario: Enter finishes a POI polygon
    Given Alice selected the POI tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (40, 40), (140, 40), and (90, 140) with the POI tool
    And Alice presses Enter
    Then Alice sent exactly 1 op during the gesture
    And Alice's render list outlines the new POI through (40, 40) (140, 40) (90, 140)

  @UI-27b @mapping @ui
  Scenario: Clicking the first vertex finishes a polygon
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (40, 40), (140, 40), (90, 140), and (40, 40) with the room tool
    Then Alice sent exactly 1 op during the gesture
    And Alice's render list outlines the new room through (40, 40) (140, 40) (90, 140)

  @UI-27b @mapping @ui
  Scenario: A double-click finishes a polygon
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (40, 40) and (140, 40) with the room tool
    And Alice double-clicks (90, 140) with the room tool
    Then Alice sent exactly 1 op during the gesture
    And Alice's render list outlines the new room through (40, 40) (140, 40) (90, 140)

  @UI-27b @OBJ-16 @mapping @ui
  Scenario: A finished polygon's box fits its vertices
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (60, 40), (140, 80), and (40, 120) with the room tool
    And Alice presses Enter
    Then Alice's model contains a room at (40, 40) sized 100 by 80
    And the new room has points (0.2, 0) (1, 0.5) (0, 1) in Alice's model

  @UI-27b @mapping @ui
  Scenario: A polygon of two vertices adds nothing
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (100, 100) and (200, 100) with the room tool
    And Alice presses Enter
    Then Alice sent no op during the gesture

  @UI-27d @mapping @ui
  Scenario: Esc abandons a polygon
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (40, 40), (140, 40), and (90, 140) with the room tool
    And Alice presses Esc
    Then Alice sent no op during the gesture
    And Alice is drawing no polygon

  @UI-27d @mapping @ui
  Scenario: Choosing another tool abandons a polygon
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    When Alice clicks points (40, 40), (140, 40), and (90, 140) with the room tool
    And Alice selects the select tool
    Then Alice sent no op during the gesture
    And Alice is drawing no polygon

  @UI-60 @mapping @ui
  Scenario: The room tool places a room centered on a click
    Given Alice turned snapping off
    When Alice clicks (133, 147) with the room tool
    Then Alice's model contains a room at (113, 132) sized 40 by 30
    And the new room has shape "rect" in Alice's model

  @UI-60 @UI-8b @mapping @ui
  Scenario: A click-placed room snaps its corner to the grid
    When Alice clicks (133, 147) with the room tool
    Then Alice's model contains a room at (110, 130) sized 40 by 30

  @UI-60 @UI-33c @mapping @ui
  Scenario: A click-placed room takes the room tool's shape
    Given Alice selected the room tool
    And Alice picked shape "ellipse" in the popover
    When Alice clicks (150, 150) with the room tool
    Then the new room has shape "ellipse" in Alice's model

  @UI-60 @UI-33g @mapping @ui
  Scenario: A click-placed room takes a typed size
    Given Alice turned snapping off
    And Alice selected the room tool
    And Alice typed width 6 in the popover
    And Alice typed height 5 in the popover
    When Alice clicks (100, 100) with the room tool
    Then Alice's model contains a room at (70, 75) sized 60 by 50

  @UI-24b @UI-60 @mapping @ui
  Scenario: A click-placed room becomes the selection
    When Alice clicks (150, 150) with the room tool
    Then the selection is the new room

  @UI-24g @UI-60 @mapping @ui
  Scenario: Placing a room by a click returns to the select tool
    When Alice clicks (150, 150) with the room tool
    Then the select tool is active

  @UI-24j @UI-60 @mapping @ui
  Scenario: A room placed by a shift-click keeps the room tool
    When Alice shift-clicks (133, 147) with the room tool
    Then Alice's model contains a room at (110, 130) sized 40 by 30
    And the room tool is active

  @UI-28 @mapping @ui
  Scenario: Dragging a vertex handle moves the vertex
    Given a poly room "Hall" at (40, 20) sized 100 by 70 with points (0, 0) (1, 0) (0.5, 1)
    And Alice selected "Hall"
    When Alice drags the vertex of "Hall" at (90, 90) to (40, 160)
    Then Alice sent exactly 1 op during the gesture
    And "Hall" has size 100 by 140 in Alice's model
    And "Hall" has points (0, 0) (1, 0) (0, 1) in Alice's model

  @UI-28 @mapping @ui
  Scenario: A vertex dragged past the box refits it
    Given a poly room "Hall" at (100, 100) sized 100 by 100 with points (0, 0) (1, 0) (0.5, 1)
    And Alice selected "Hall"
    When Alice drags the vertex of "Hall" at (100, 100) to (0, 100)
    Then "Hall" is at (0, 100) in Alice's model
    And "Hall" has size 200 by 100 in Alice's model
    And "Hall" has points (0, 0) (1, 0) (0.75, 1) in Alice's model

  @UI-28b @mapping @ui
  Scenario: Dragging an edge handle inserts a vertex
    Given a poly room "Hall" at (100, 100) sized 100 by 100 with points (0, 0) (1, 0) (0.5, 1)
    And Alice selected "Hall"
    When Alice drags the edge handle of "Hall" at (150, 100) to (150, 0)
    Then Alice sent exactly 1 op during the gesture
    And "Hall" is at (100, 0) in Alice's model
    And "Hall" has points (0, 0.5) (0.5, 0) (1, 0.5) (0.5, 1) in Alice's model

  @UI-28c @mapping @ui
  Scenario: Double-clicking a vertex handle removes the vertex
    Given a poly room "Hall" at (40, 40) sized 100 by 100 with points (0, 0) (1, 0) (1, 1) (0, 1)
    And Alice selected "Hall"
    When Alice double-clicks the vertex of "Hall" at (140, 140)
    Then Alice sent exactly 1 op during the gesture
    And "Hall" has points (0, 0) (1, 0) (0, 1) in Alice's model

  @UI-28c @mapping @ui
  Scenario: A polygon keeps its last three vertices
    Given a poly room "Hall" at (40, 40) sized 100 by 100 with points (0, 0) (1, 0) (0.5, 1)
    And Alice selected "Hall"
    When Alice double-clicks the vertex of "Hall" at (90, 140)
    Then Alice sent no op during the gesture

  @UI-28d @mapping @ui
  Scenario: A polygon with 64 vertices shows no edge handles
    Given a poly room "Hall" at (20, 20) sized 160 by 160 with 64 points
    When Alice selects "Hall"
    Then Alice's board shows no edge handles on "Hall"
    And Alice's board shows a vertex handle at each vertex of "Hall"

  @UI-28d @mapping @ui
  Scenario: Dragging the middle of an edge of a polygon with 64 vertices inserts no vertex
    Given a poly room "Hall" at (20, 20) sized 160 by 160 with 64 points
    And Alice selected "Hall"
    When Alice drags from the middle of the first edge of "Hall" to (260, 100)
    Then Alice sent no op giving "Hall" more than 64 points

  @UI-29 @mapping @ui
  Scenario Outline: The popover edits a label
    Given a valid <kind> "Thing"
    And Alice selected "Thing"
    When Alice types label "Gate" in the popover
    Then Alice sent exactly 1 op during the gesture
    And "Thing" has label "Gate" in Alice's model

    Examples:
      | kind    |
      | room    |
      | poi     |
      | line    |
      | image   |

  @UI-29 @mapping @ui
  Scenario: An unchanged label sends nothing
    Given a rect room "Hall" at (100, 100) sized 200 by 120 labelled "Great Hall"
    And Alice selected "Hall"
    When Alice types label "Great Hall" in the popover
    Then Alice sent no op during the gesture

  @UI-93 @UI-13 @ui
  Scenario Outline: Label headings follow note levels
    Given a valid room "Sheet" labelled with:
      """
      # Stats
      ## Gear
      HP 12
      """
    Then "Sheet" draws the level <level> label heading "<text>"
    And "Sheet" keeps label heading sizes in note order

    Examples:
      | level | text  |
      | 1     | Stats |
      | 2     | Gear  |

  @UI-93 @UI-13 @ui
  Scenario: Text between double asterisks in a label is drawn bold
    Given a valid room "Sheet" labelled "HP **12** of 20"
    Then "Sheet" draws the label line "HP 12 of 20" with "12" bold

  @UI-93 @UI-13 @ui
  Scenario Outline: A backslash keeps a label marker as written
    Given a valid room "Sheet" labelled "<source>"
    Then "Sheet" draws the label line "<drawn>"

    Examples:
      | source       | drawn      |
      | \# Stats     | # Stats    |
      | HP \**12**   | HP **12**  |
      | \---         | ---        |
      | \->Title<-   | ->Title<-  |
      | C:\temp      | C:\temp    |

  @UI-93 @UI-13 @ui
  Scenario: Arrow markers in a label drop their markers and inner spaces
    Given a valid room "Sheet" labelled "->  Title  <-"
    Then "Sheet" draws the label line "Title"

  @UI-93 @UI-12 @ui
  Scenario: Other markup in a label is drawn as written
    Given a valid room "Sheet" labelled "<img src=x onerror=window.pwned=1> *it* _it_ [a](b)"
    Then "Sheet" draws the label line "<img src=x onerror=window.pwned=1> *it* _it_ [a](b)"
    And the page has not run injected markup

  @UI-93b @UI-13 @ui
  Scenario Outline: Every labelled kind keeps its source lines
    Given a valid <kind> "Thing" labelled with:
      """
      ## Name
      ---
      detail
      """
    Then "Thing" draws the label block:
      """
      Name

      detail
      """

    Examples:
      | kind  |
      | room  |
      | line  |
      | poi   |
      | image |
      | frame |

  @UI-93b @ui
  Scenario: A long label line does not wrap
    Given a valid room "Sheet" labelled "the quick brown fox jumps over the lazy dog"
    Then "Sheet" renders exactly 1 label line
    And "Sheet" draws the label line "the quick brown fox jumps over the lazy dog"

  @UI-93b @UI-13 @ui
  Scenario: Blank and rule-only label lines are kept
    Given a valid room "Sheet" labelled with:
      """
      first

      ---

      last
      """
    Then "Sheet" draws the label block:
      """
      first



      last
      """

  @UI-93b @ui
  Scenario: Label lines remain at low zoom
    Given a valid room "Sheet" labelled with:
      """
      ## Name
      ---
      detail
      """
    When Alice clicks the "zoom -" button 20 times
    Then "Sheet" draws the label block:
      """
      Name

      detail
      """

  @UI-93b @UI-13 @ui
  Scenario: A label rule spans its widest drawn line
    Given a valid room "Sheet" labelled with:
      """
      ## Road
      ---
      a much longer detail line
      """
    Then the rule of "Sheet" spans its widest label line

  @UI-15b @UI-93b @ui
  Scenario: A multi-line room label is centred on the room
    Given a rect room "Hall" at (100, 100) sized 200 by 120
    And "Hall" is labelled with:
      """
      ## Vestry
      ---
      locked
      """
    Then Alice's render list centers the label block of "Hall" at (200, 160)

  @UI-31 @UI-93b @ui
  Scenario: A multi-line POI label hangs from its single-line position
    Given a POI "Gate" at (100, 100) sized 10 by 10
    And "Gate" is labelled with:
      """
      ## Gate
      ---
      locked
      """
    Then Alice's render list hangs the label block of "Gate" below its box

  @UI-31b @UI-93b @ui
  Scenario: A multi-line line label is centred on the path midpoint
    Given a straight line "Rope" from (100, 100) to (300, 160)
    And "Rope" is labelled with:
      """
      ## Bridge
      ---
      3w
      """
    Then Alice's render list centers the label block of "Rope" at (200, 130)

  @UI-39 @UI-93b @ui
  Scenario: A multi-line image label hangs from its single-line position
    Given Alice uploaded a 300 by 200 PNG
    And an image "Map" referencing that upload at (100, 100) sized 300 by 200
    And "Map" is labelled with:
      """
      ## Cellar
      ---
      flooded
      """
    Then Alice's render list hangs the label block of "Map" below its box

  @UI-93e @UI-30 @ui
  Scenario: Dragging from a later label line moves the whole label
    Given a rect room "Hall" at (100, 100) sized 200 by 120
    And "Hall" is labelled with:
      """
      ## Vestry
      ---
      locked from within
      """
    And Alice selected "Hall"
    When Alice drags the later label line of "Hall" by (10, 5)
    Then "Hall" has label offset (10, 5) in Alice's model
    And "Hall" is at (100, 100) in Alice's model

  @UI-93d @UI-29 @ui
  Scenario: A multi-line popover label commits with Enter
    Given a valid room "Thing"
    And Alice selected "Thing"
    When Alice fills label "Vestry" in the popover without committing
    And Alice presses Shift+Enter
    And Alice types "locked" in the label field
    Then Alice sent no op during the gesture
    When Alice presses Enter
    Then Alice sent exactly 1 op during the gesture
    And "Thing" has label source in Alice's model:
      """
      Vestry
      locked
      """

  @UI-93d @ui
  Scenario: Enter during IME composition does not commit a label
    Given a valid room "Thing" labelled with:
      """
      Vestry
      locked
      """
    And Alice selected "Thing"
    When Alice fills the label field with:
      """
      Vestry
      unlocked
      """
    And Alice composes Enter in the label field
    Then Alice sent no op during the gesture
    And "Thing" has label source in Alice's model:
      """
      Vestry
      locked
      """
    And the label field shows:
      """
      Vestry
      unlocked
      """

  @UI-93d @ui
  Scenario: The label field grows to fit its source
    Given a valid room "Thing" labelled "Vestry"
    And Alice selected "Thing"
    And the label field height is noted
    When Alice fills the label field with:
      """
      Vestry
      locked
      two ghouls
      """
    Then the label field grows to fit its source
    And the label field shows:
      """
      Vestry
      locked
      two ghouls
      """

  @UI-95 @ui
  Scenario Outline: A pasted line-ending character in a note becomes a line break
    Given a note "Hub" at (100, 100) sized 80 by 40
    And Alice opened "Hub" for editing
    When Alice pastes the characters U+0041, <character> and U+0042
    Then the note page field holds:
      """
      A
      B
      """

    Examples:
      | character |
      | U+000B    |
      | U+0085    |
      | U+2029    |

  @UI-95 @ui
  Scenario Outline: A pasted control character vanishes from a note
    Given a note "Hub" at (100, 100) sized 80 by 40
    And Alice opened "Hub" for editing
    When Alice pastes the characters U+0041, <character> and U+0042
    Then the note page field holds "AB"

    Examples:
      | character |
      | U+0000    |
      | U+007F    |
      | U+009B    |

  @UI-95 @ui
  Scenario: A pasted paragraph separator in a label becomes a line break
    Given a valid room "Thing"
    And Alice selected "Thing"
    When Alice pastes the characters U+0041, U+2029 and U+0042 into the label field
    Then the label field shows:
      """
      A
      B
      """

  @UI-95b @ui
  Scenario Outline: The chamber name field cleans pasted text
    When Alice pastes the characters U+0041, <character> and U+0042 into the chamber name field
    Then the chamber name field shows "<shown>"

    Examples:
      | character | shown |
      | U+0009    | A B   |
      | U+2028    | A B   |
      | U+0007    | AB    |

  @UI-95b @ui
  Scenario: The name prompt cleans pasted text
    Given a visitor on the chamber join page
    And the visitor entered the obol
    When the visitor pastes the characters U+0041, U+000B and U+0042 into the name prompt
    Then the name prompt field holds "A B"

  @UI-95c @ui
  Scenario: Restyling a note cleans text stored before
    Given a note "Hub" at (100, 100) sized 80 by 40 stored with text of the characters U+0041, U+000B and U+0042
    And Alice opened "Hub" for editing
    When Alice unchecks wrap in the note page header
    Then "Hub" has text of the characters U+0041, U+000A and U+0042 in Alice's model

  @UI-30 @mapping @ui
  Scenario: Dragging a selected room's label moves only the label
    Given a rect room "Hall" at (100, 100) sized 200 by 120 labelled "Great Hall"
    And Alice selected "Hall"
    When Alice drags the label of "Hall" by (50, -30)
    Then Alice sent exactly 1 op during the gesture
    And "Hall" is at (100, 100) in Alice's model
    And "Hall" has label offset (50, -30) in Alice's model

  @UI-30 @ui
  Scenario: Dragging a selected image's label moves only the label
    Given Alice uploaded a 300 by 200 PNG
    And an image "Map" referencing that upload at (40, 40) sized 75 by 50 labelled "Cellar"
    And Alice selected "Map"
    When Alice drags the label of "Map" by (50, -30)
    Then Alice sent exactly 1 op during the gesture
    And "Map" is at (40, 40) in Alice's model
    And "Map" has label offset (50, -30) in Alice's model

  @UI-30 @mapping @ui
  Scenario: A second label drag adds to the offset
    Given a POI "Gate" at (100, 100) sized 10 by 10 labelled "Gate" with label offset (10, 0)
    And Alice selected "Gate"
    When Alice drags the label of "Gate" by (20, 10)
    Then "Gate" has label offset (30, 10) in Alice's model

  @UI-30b @mapping @ui
  Scenario: Dragging the label of an unselected POI moves the POI
    Given a POI "Gate" at (100, 100) sized 10 by 10 labelled "Gate"
    When Alice drags the label of "Gate" by (50, 30)
    Then "Gate" is at (150, 130) in Alice's model
    And "Gate" has no label offset in Alice's model

  @UI-30c @mapping @ui
  Scenario: A dragged label keeps its exact offset with snapping on
    Given a rect room "Hall" at (100, 100) sized 200 by 120 labelled "Great Hall"
    And Alice selected "Hall"
    When Alice drags the label of "Hall" by (13, -7)
    Then "Hall" has label offset (13, -7) in Alice's model

  @UI-31 @mapping @ui
  Scenario: A POI is drawn as a box filled with its color
    Given a POI "Statue" at (100, 100) sized 20 by 20 with color "#ff0000"
    Then Alice's canvas shows red 3 units inside each corner of "Statue"

  @UI-31 @mapping @ui
  Scenario: A POI shows its label below its box
    Given a POI "Gate" at (100, 100) sized 10 by 10 labelled "Gate"
    Then Alice's render list labels "Gate" with "Gate" centered below its box

  @UI-31 @poikinds @mapping @ui
  Scenario: A point POI is drawn as a dot of its color
    Given a point POI "Well" at (150, 150) with color "#ff0000"
    Then Alice's canvas shows red at the center of "Well"

  @UI-31 @poikinds @mapping @ui
  Scenario: A point POI shows its label below its dot
    Given a point POI "Well" at (150, 150) labelled "Well"
    Then Alice's render list labels "Well" with "Well" centered below its dot

  @UI-13 @OBJ-15b @poikinds @mapping @ui
  Scenario: A point POI is centered on its point
    Given a point POI "Well" at (150, 120)
    Then Alice's render list has the center of "Well" at (150, 120)

  @UI-31d @poikinds @mapping @ui
  Scenario: A click on a point POI's dot selects it
    Given a point POI "Well" at (150, 150)
    When Alice clicks (150.5, 150.5) with the select tool
    Then the selection is "Well"

  @UI-31d @LINE-5 @poikinds @mapping @ui
  Scenario: A line end released on a point POI's dot attaches to it
    Given a point POI "Well" at (150, 120)
    When Alice drags with the line tool from (100, 100) to (150.25, 120.5)
    Then the new line's last end is attached to "Well"

  @UI-31e @poikinds @mapping @ui
  Scenario: Picking point collapses a POI to the center of its box
    Given a POI "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    When Alice picks shape "point" in the popover
    Then "Altar" has shape "point" in Alice's model
    And "Altar" is at (110, 110) in Alice's model
    And "Altar" has size 0 by 0 in Alice's model

  @UI-31e @poikinds @mapping @ui
  Scenario Outline: Picking a sized shape gives a point POI half a square
    Given a point POI "Well" at (150, 150)
    And Alice selected "Well"
    When Alice picks shape "<shape>" in the popover
    Then "Well" has shape "<shape>" in Alice's model
    And "Well" is at (147.5, 147.5) in Alice's model
    And "Well" has size 5 by 5 in Alice's model

    Examples:
      | shape   |
      | rect    |
      | ellipse |

  @UI-31f @poiicons @poikinds @mapping @ui
  Scenario Outline: A POI's icon is drawn in ink over its fill
    Given <article> <shape> POI "Statue" at (100, 100) sized 20 by 20 with color "#ff0000" and icon "circle"
    Then Alice's canvas shows ink at the center of "Statue"

    Examples:
      | article | shape   |
      | a       | rect    |
      | an      | ellipse |

  @UI-31g @UI-13 @poiicons @mapping @ui
  Scenario: A rect POI's icon is centered on its box
    Given a POI "Gate" at (100, 100) sized 40 by 20 with icon "star"
    Then Alice's render list centers the "star" icon of "Gate" on (120, 110)

  @UI-31g @poiicons @mapping @ui
  Scenario: A polygon POI's icon sits on its centroid
    Given a poly POI "Altar" at (100, 100) sized 200 by 120 with points (0.5, 0) (1, 1) (0, 1) with icon "circle"
    Then Alice's render list centers the "circle" icon of "Altar" on (200, 180)

  @UI-31g @poiicons @mapping @ui
  Scenario: A polygon POI's icon falls back to its box center
    Given a poly POI "Bend" at (100, 100) sized 100 by 100 with points (0, 0) (0.1, 0) (0.1, 0.9) (1, 0.9) (1, 1) (0, 1) with icon "circle"
    Then Alice's render list centers the "circle" icon of "Bend" on (150, 150)

  @UI-31h @poiicons @mapping @ui
  Scenario: A POI's icon fits within its box's shorter side
    Given a POI "Gate" at (100, 100) sized 8 by 4 with icon "square"
    Then Alice's render list draws the icon of "Gate" narrower than the shorter side of its box

  @UI-31h @poiicons @mapping @ui
  Scenario: A larger POI draws a larger icon
    Given a POI "Small" at (100, 100) sized 4 by 4 with icon "star"
    And a POI "Large" at (200, 100) sized 8 by 8 with icon "star"
    Then Alice's render list draws the icon of "Large" wider than the icon of "Small"

  @UI-31h @poiicons @mapping @ui
  Scenario: Large POIs share one icon size
    Given a POI "Hall" at (100, 100) sized 60 by 60 with icon "star"
    And a POI "Vault" at (200, 100) sized 100 by 100 with icon "star"
    Then Alice's render list draws the icons of "Hall" and "Vault" at one width

  @UI-31i @poiicons @mapping @ui
  Scenario: A POI's icon keeps its world size when zoomed
    Given a POI "Vault" at (100, 100) sized 100 by 100 with icon "star"
    And a board open for Bob in the same chamber
    When Bob zoomed the view
    Then Alice and Bob draw the icon of "Vault" at one world width

  @UI-31j @poiicons @poikinds @mapping @ui
  Scenario: A point POI with an icon draws it in place of its dot
    Given a point POI "Well" at (150, 150) with icon "star"
    Then Alice's render list centers the "star" icon of "Well" on (150, 150)

  @UI-31j @poiicons @poikinds @mapping @ui
  Scenario: A point POI's icon is drawn in its color
    Given a point POI "Well" at (150, 150) with color "#ff0000" and icon "star"
    Then Alice's canvas shows red at the center of "Well"

  @UI-31k @poiicons @poikinds @mapping @ui
  Scenario: A point POI's icon keeps its screen size when zoomed
    Given a point POI "Well" at (150, 150) with icon "star"
    And a board open for Bob in the same chamber
    When Bob zoomed the view
    Then Alice and Bob draw the icon of "Well" at one screen width

  @UI-31d @poiicons @poikinds @mapping @ui
  Scenario: A click on a point POI's icon selects it
    Given a point POI "Well" at (150, 150) with icon "star"
    When Alice clicks (151.6, 150) with the select tool
    Then the selection is "Well"

  @UI-31 @poiicons @poikinds @mapping @ui
  Scenario: A point POI with an icon shows its label below its icon
    Given a point POI "Well" at (150, 150) labelled "Well" with icon "star"
    Then Alice's render list labels "Well" with "Well" centered below its icon

  @UI-31b @curves @mapping @ui
  Scenario: A line label sits at the middle of its path
    Given a straight line "Rope" from (100, 100) to (300, 160) labelled "Bridge"
    Then Alice's render list labels "Rope" with "Bridge" at (200, 130)

  @UI-31b @UI-17e @mapping @ui
  Scenario: A line label sits at the middle of its drawn path
    Given a rect room "A" at (100, 100) sized 40 by 20
    And a straight line "Rope" from (300, 110) to "A" labelled "Bridge"
    Then Alice's render list labels "Rope" with "Bridge" at (220, 110)

  @UI-31c @mapping @ui
  Scenario: A room label with an offset is drawn off its default position
    Given a rect room "Hall" at (100, 100) sized 200 by 120 labelled "Great Hall" with label offset (20, -30)
    Then Alice's render list labels "Hall" with "Great Hall" at (220, 130)

  @UI-31c @ui
  Scenario: An image label with an offset is drawn off its default position
    Given Alice uploaded a 300 by 200 PNG
    And an image "Map" referencing that upload at (100, 100) sized 300 by 200 labelled "Cellar" with label offset (20, -30)
    Then Alice's render list labels "Map" with "Cellar" offset by (20, -30) from below its box

  @UI-31c @curves @mapping @ui
  Scenario: A line label with an offset is drawn off the middle of its path
    Given a straight line "Rope" from (100, 100) to (300, 160) labelled "Bridge" with label offset (0, 20)
    Then Alice's render list labels "Rope" with "Bridge" at (200, 150)

  @UI-32 @ui
  Scenario: The wordmark leads to the landing page
    When Alice clicks the wordmark
    Then Alice is on the landing page

  @UI-32b @ui
  Scenario: The landing wordmark leads to the landing page
    Given a visitor on the landing page
    When the visitor clicks the wordmark
    Then the visitor is on the landing page
    And the wordmark links to the landing page

  @UI-32b @ui
  Scenario: The revealed-obol wordmark leads to the landing page
    Given a visitor shown the obol of a new chamber
    When the visitor clicks the wordmark
    Then the visitor is on the landing page
    And the wordmark links to the landing page

  @UI-10j @ui
  Scenario: Activating the revealed chamber link opens the chamber join page in the landing app
    Given a visitor shown the obol of a new chamber
    When the visitor activates the revealed chamber link
    Then the visitor is on the chamber join page
    And the landing app did not reload
    And the browser address is the chamber join route

  @UI-10j @ui
  Scenario: Browser back from the chamber join page restores the obol reveal
    Given a visitor shown the obol of a new chamber
    When the visitor activates the revealed chamber link
    And the visitor goes back
    Then the obol is displayed
    And the browser address is the obol reveal route
    And the landing app did not reload

  @UI-10j @ui
  Scenario: The revealed chamber link points to the canonical chamber URL
    Given a visitor shown the obol of a new chamber
    Then the revealed chamber link points to the canonical chamber URL

  @UI-10j @ui
  Scenario: A modified click on the revealed chamber link follows normal routing
    Given a visitor shown the obol of a new chamber
    When the visitor activates the revealed chamber link with a modified click
    Then the obol is displayed
    And the browser address is the obol reveal route

  @UI-10k @ui
  Scenario: Creating a chamber pushes the obol reveal route
    Given a visitor on the landing page
    When the visitor creates a chamber
    Then the obol is displayed
    And the browser address is the obol reveal route
    And the landing app did not reload

  @UI-10k @ui
  Scenario: Browser back from the obol reveal route shows the landing entry
    Given a visitor shown the obol of a new chamber
    When the visitor goes back
    Then the visitor is on the landing page
    And the browser address is the landing page
    And the landing app did not reload

  @UI-10k @ui
  Scenario: Browser forward to the obol reveal route restores the obol reveal
    Given a visitor shown the obol of a new chamber
    When the visitor goes back
    And the visitor goes forward
    Then the obol is displayed
    And the browser address is the obol reveal route
    And the landing app did not reload

  @UI-32b @ui
  Scenario: The chamber join page wordmark leads to the landing page
    Given a visitor on the chamber join page
    When the visitor clicks the wordmark
    Then the visitor is on the landing page
    And the wordmark links to the landing page

  @API-12 @UI-94 @ui
  Scenario: A visitor's browser shows the dead end for a missing page
    When a visitor opens a missing page
    Then the visitor sees the heading "A dead end. This path leads nowhere."

  @UI-32b @ui
  Scenario: The error page wordmark leads to the landing page
    Given a visitor on a missing page
    When the visitor clicks the wordmark
    Then the visitor is on the landing page
    And the wordmark links to the landing page

  @UI-83 @ui
  Scenario: The landing page shows the server's version
    When a visitor opens the landing page
    Then the visitor sees the server's version

  @UI-83 @ui
  Scenario: The revealed-obol page shows the server's version
    Given a visitor on the landing page
    When the visitor creates a chamber
    Then the obol is displayed
    And the visitor sees the server's version

  @UI-83 @ui
  Scenario: The chamber join page shows the server's version
    When a visitor opens the chamber join page
    Then the visitor sees the server's version

  @UI-83 @ui
  Scenario: The error page shows the server's version
    When a visitor opens a missing page
    Then the visitor sees the server's version

  @UI-87 @UI-87b @ui
  Scenario: The landing page links to the source repository
    When a visitor opens the landing page
    Then the landing page links to "https://github.com/pierec/cudgelvtt" reading "github.com/pierec/cudgelvtt"

  @UI-87 @ui
  Scenario: The revealed-obol page links to the source repository
    Given a visitor on the landing page
    When the visitor creates a chamber
    Then the obol is displayed
    And the obol reveal page links to "https://github.com/pierec/cudgelvtt" reading "github.com/pierec/cudgelvtt"

  @UI-87c @ui
  Scenario: Following the source link keeps the revealed obol on screen
    Given a visitor on the landing page
    And the visitor created a chamber there
    When the visitor follows the source link
    Then "https://github.com/pierec/cudgelvtt" opens in a new tab
    And the obol is displayed

  @UI-87e @UI-87b @ui
  Scenario: The chamber join page links to the source repository
    When a visitor opens the chamber join page
    Then the chamber join page links to "https://github.com/pierec/cudgelvtt" reading "github.com/pierec/cudgelvtt"

  @UI-87c @ui
  Scenario: Following the chamber join page's source link keeps the typed obol
    Given a visitor on the chamber join page
    And the visitor typed an obol without entering it
    When the visitor follows the source link
    Then "https://github.com/pierec/cudgelvtt" opens in a new tab
    And the visitor's obol field still holds the typed obol

  @UI-90 @ui
  Scenario: The landing page folds its privacy guarantees away
    When a visitor opens the landing page
    Then the visitor's page shows the privacy disclosure folded

  @UI-90 @ui
  Scenario: The revealed-obol page folds its privacy guarantees away
    Given a visitor on the landing page
    When the visitor creates a chamber
    Then the obol is displayed
    And the visitor's page shows the privacy disclosure folded

  @UI-90 @ui
  Scenario: The chamber join page folds its privacy guarantees away
    When a visitor opens the chamber join page
    Then the visitor's page shows the privacy disclosure folded

  @UI-90b @UI-90c @ui
  Scenario: Unfolding the privacy disclosure shows the guarantees
    Given a visitor on the landing page
    When the visitor unfolds the privacy disclosure
    Then the privacy disclosure shows these guarantees:
      | guarantee |
      | No accounts, no emails, no passwords. The obol is the only key, and this server keeps only a salted hash of it. |
      | Looking around sets no cookie. Joining a chamber sets one that scripts cannot read and only that chamber receives. It holds a random id for your visit, the name you go by, and when it expires. |
      | Your browser remembers the last name you chose, so the next chamber can greet you by it. |
      | No tracking, no analytics, no advertising. Every font, picture and script comes from this server, and nothing is fetched from anywhere else. |
      | The server's log notes members coming, going and renaming, by chamber and by name, but never your address, your obol or your cookie. Its tallies, if the operator turns them on, count only totals and name no chamber, member or address. |
      | Anyone holding the obol sees what is on the board. This server keeps what you put there until its operator removes the chamber, and pictures stay even after they are deleted from the board. |
      | This server is self-hosted: whoever runs it, and any proxy in front of it, may keep their own records, addresses included. Ask your host. |
    And the visitor is still on the same page

  @UI-90b @ui
  Scenario: Folding the privacy disclosure again hides the guarantees
    Given a visitor on the landing page
    And the visitor unfolded the privacy disclosure
    When the visitor folds the privacy disclosure
    Then the visitor's page shows the privacy disclosure folded

  @UI-90b @ui
  Scenario: Unfolding the privacy disclosure keeps the revealed obol on screen
    Given a visitor on the landing page
    And the visitor created a chamber there
    When the visitor unfolds the privacy disclosure
    Then the visitor is still on the same page
    And the obol is displayed

  @UI-90b @ui
  Scenario: Unfolding the chamber join page's privacy disclosure keeps the typed obol
    Given a visitor on the chamber join page
    And the visitor typed an obol without entering it
    When the visitor unfolds the privacy disclosure
    Then the visitor is still on the same page
    And the visitor's obol field still holds the typed obol

  @UI-90d @UI-90c @ui
  Scenario: The chamber join page shows the landing page's privacy guarantees
    Given a visitor on the chamber join page
    When the visitor unfolds the privacy disclosure
    Then the privacy disclosure shows the same guarantees as the landing page's

  @UI-91 @ui
  Scenario: The landing page loads only from the server
    When a visitor opens the landing page
    Then the visitor's page requested nothing from another origin

  @UI-91 @ui
  Scenario: The revealed-obol page loads only from the server
    Given a visitor on the landing page
    When the visitor creates a chamber
    Then the obol is displayed
    And the visitor's page requested nothing from another origin

  @UI-91 @ui
  Scenario: The chamber join page loads only from the server
    When a visitor opens the chamber join page
    Then the visitor's page requested nothing from another origin

  @UI-91 @ui
  Scenario: The error page loads only from the server
    When a visitor opens a missing page
    Then the visitor sees the heading "A dead end. This path leads nowhere."
    And the visitor's page requested nothing from another origin

  @UI-91 @ui
  Scenario: The board loads only from the server
    Given an image "Map" on the board
    When Bob opens the board
    Then Bob's page requested nothing from another origin

  @UI-33 @UI-33b @decorations @curves @poiicons @mapping @ui
  Scenario Outline: A placing tool shows its options
    When Alice selects the <tool> tool
    Then the popover shows only <options>

    Examples:
      | tool  | options                                |
      | room  | "w, h, shape, color"                   |
      | frame | "weight, dash, color"                  |
      | POI   | "w, h, shape, icon, color"             |
      | line  | "weight, dash, double, crossed, color" |

  @UI-33 @mapping @ui
  Scenario Outline: A tool without options shows no popover
    When Alice selects the <tool> tool
    Then the popover is hidden

    Examples:
      | tool       |
      | pan        |
      | select     |
      | note       |

  @UI-61 @mapping @ui
  Scenario Outline: The popover names the placing tool
    When Alice selects the <tool> tool
    Then the popover is titled "<title>"

    Examples:
      | tool  | title         |
      | room  | placing room  |
      | frame | placing frame |
      | POI   | placing POI   |
      | line  | placing line  |

  @UI-61 @mapping @ui
  Scenario Outline: The popover names the selection
    Given a rect room "Hall" at (40, 40) sized 40 by 20
    And a rect room "Crypt" at (100, 40) sized 40 by 20
    And a note "A" at (160, 40) sized 40 by 40
    When Alice selects "<names>"
    Then the popover is titled "<title>"

    Examples:
      | names       | title              |
      | Hall        | selected room      |
      | A           | selected note      |
      | Hall, Crypt | selected 2 rooms   |
      | Hall, A     | selected 2 objects |

  @UI-61 @UI-33 @mapping @ui
  Scenario: A placing tool's title replaces the selection's
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    When Alice selects the line tool
    Then the popover is titled "placing line"

  @UI-85 @mapping @ui
  Scenario Outline: The popover names the selection's layer
    Given a rect room "Hall" at (10, 10) sized 40 by 20
    And a rect room "Crypt" at (60, 10) sized 40 by 20
    And a POI "Altar" at (110, 10) sized 10 by 10
    And a note "A" at (10, 60) sized 30 by 20
    And a note "B" at (50, 60) sized 30 by 20
    And a line "Rope" from (10, 130) to (100, 150)
    And an image "Map" on the board
    When Alice selects "<names>"
    Then the popover names the layer "<layer>"

    Examples:
      | names       | layer   |
      | Hall        | beneath |
      | Altar       | atop    |
      | A           | atop    |
      | Rope        | atop    |
      | Map         | atop    |
      | Hall, Crypt | beneath |
      | A, B        | atop    |

  @UI-85 @UI-33 @mapping @ui
  Scenario Outline: The popover names the placing tool's layer
    When Alice selects the <tool> tool
    Then the popover names the layer "<layer>"

    Examples:
      | tool  | layer   |
      | room  | beneath |
      | frame | atop    |
      | POI   | atop    |
      | line  | atop    |

  @UI-85 @UI-33 @mapping @ui
  Scenario: A placing tool's layer replaces the selection's
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    When Alice selects the POI tool
    Then the popover names the layer "atop"

  @UI-85b @mapping @ui
  Scenario: A selection spanning both layers names no layer
    Given a rect room "Hall" at (40, 40) sized 40 by 20
    And a note "A" at (160, 40) sized 40 by 40
    When Alice selects "Hall, A"
    Then the popover names no layer

  @UI-85c @mapping @hex @ui
  Scenario Outline: The popover's layer explains itself on hover
    Given a rect room "Hall" at (40, 40) sized 40 by 20
    And a POI "Altar" at (160, 40) sized 10 by 10
    When Alice selects "<names>"
    Then the popover's layer has the tooltip "<tooltip>"

    Examples:
      | names | tooltip                                              |
      | Hall  | drawn beneath every POI, note, line, image and frame |
      | Altar | drawn atop every room and hex                        |

  @UI-33 @decorations @curves @mapping @ui
  Scenario: A placing tool's options replace the selection's properties
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    When Alice selects the line tool
    Then the popover shows only "weight, dash, double, crossed, color"

  @UI-33c @mapping @ui
  Scenario: A shape chosen for the room tool shapes the drawn room
    Given Alice selected the room tool
    And Alice picked shape "ellipse" in the popover
    When Alice drags a box with the room tool from (100, 100) to (200, 160)
    Then the new room has shape "ellipse" in Alice's model

  @UI-33c @poikinds @mapping @ui
  Scenario: A shape chosen for the POI tool shapes the placed POI
    Given Alice selected the POI tool
    And Alice picked shape "point" in the popover
    When Alice clicks (150, 150) with the POI tool
    Then the new POI has shape "point" in Alice's model

  @UI-2 @UI-33c @poikinds @mapping @ui
  Scenario: A dragged ellipse POI keeps its shape
    Given Alice selected the POI tool
    And Alice picked shape "ellipse" in the popover
    When Alice drags a box with the POI tool from (100, 100) to (200, 160)
    Then the new POI has shape "ellipse" in Alice's model

  @UI-33c @mapping @ui
  Scenario: A color chosen for the POI tool colors the placed POI
    Given Alice selected the POI tool
    And Alice picked the fill color "#aa0000" in the popover
    When Alice clicks (150, 150) with the POI tool
    Then the new POI has color "#aa0000" in Alice's model

  @UI-33c @UI-92d @poiicons @mapping @ui
  Scenario: An icon chosen for the POI tool marks the placed POI
    Given Alice selected the POI tool
    And Alice picked icon "star" in the popover
    When Alice clicks (150, 150) with the POI tool
    Then the new POI has icon "star" in Alice's model

  @UI-33c @curves @mapping @ui
  Scenario: A dash chosen for the line tool styles the drawn line
    Given Alice selected the line tool
    And Alice picked dash "dotted" in the popover
    When Alice drags with the line tool from (10, 10) to (100, 60)
    Then the new line has dash "dotted" in Alice's model

  @UI-33c @decorations @mapping @ui
  Scenario: Decorations chosen for the line tool decorate the drawn line
    Given Alice selected the line tool
    And Alice ticked "double" in the popover
    And Alice ticked "crossed" in the popover
    When Alice drags with the line tool from (10, 10) to (100, 60)
    Then the new line has decorations "double, crossed" in Alice's model

  @UI-33c @mapping @ui
  Scenario: A polygon takes the room tool's color
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    And Alice picked the fill color "#aa0000" in the popover
    When Alice clicks points (40, 40), (140, 40), and (90, 140) with the room tool
    And Alice presses Enter
    Then the new room has shape "poly" in Alice's model
    And the new room has color "#aa0000" in Alice's model

  @UI-33d @mapping @ui
  Scenario Outline: A placing tool's options start at its kind's defaults
    When Alice selects the <tool> tool
    Then the popover shows <option> <value>

    Examples:
      | tool  | option | value     |
      | room  | shape  | "rect"    |
      | room  | color  | "#d9d2c3" |
      | POI   | shape  | "rect"    |
      | POI   | color  | "#c9a66b" |

  @UI-33d @UI-92d @poiicons @mapping @ui
  Scenario: The POI tool starts without an icon
    When Alice selects the POI tool
    Then the popover shows icon "none"

  @UI-33d @UI-59 @decorations @curves @mapping @ui
  Scenario Outline: The line tool's options start at the line defaults
    When Alice selects the line tool
    Then the popover shows <option> <value>

    Examples:
      | option  | value     |
      | weight  | "fine"    |
      | dash    | "solid"   |
      | double  | "off"     |
      | crossed | "off"     |
      | color   | "#4a4036" |

  @UI-33d @mapping @ui
  Scenario: A tool option holds for later placements
    Given Alice selected the POI tool
    And Alice picked shape "point" in the popover
    And Alice clicked (100, 100) with the POI tool
    When Alice clicks (300, 100) with the POI tool
    Then the new POI has shape "point" in Alice's model

  @UI-33d @mapping @ui
  Scenario: A tool option survives switching tools
    Given Alice selected the room tool
    And Alice picked shape "ellipse" in the popover
    And Alice switched to the select tool and back to the room tool
    Then the popover shows shape "ellipse"

  @UI-33d @mapping @ui
  Scenario: A reload resets tool options
    Given Alice selected the room tool
    And Alice picked shape "ellipse" in the popover
    When Alice reloads the page
    And Alice selects the room tool
    Then the popover shows shape "rect"

  @UI-33d @mapping @ui
  Scenario: Editing a selected room leaves the room tool's options
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    And Alice picked the fill color "#aa0000" in the popover
    When Alice selects the room tool
    Then the popover shows color "#d9d2c3"

  @UI-33d @mapping @ui
  Scenario: A tool option leaves the selected object unchanged
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    And Alice selected the room tool
    When Alice picks the fill color "#aa0000" in the popover
    Then Alice sent no op during the gesture

  @UI-33e @mapping @ui
  Scenario: Choosing a tool option sends nothing
    Given Alice selected the room tool
    When Alice picks shape "ellipse" in the popover
    Then Alice sent no op during the gesture

  @UI-33f @mapping @ui
  Scenario: A box dragged with polygon chosen becomes a four-cornered polygon
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    When Alice drags a box with the room tool from (100, 100) to (200, 160)
    Then the new room has shape "poly" in Alice's model
    And the new room has points (0, 0) (1, 0) (1, 1) (0, 1) in Alice's model

  @UI-33f @poikinds @mapping @ui
  Scenario: A box dragged with the POI tool set to polygon becomes a four-cornered polygon
    Given Alice selected the POI tool
    And Alice picked shape "poly" in the popover
    When Alice drags a box with the POI tool from (100, 100) to (200, 160)
    Then the new POI has shape "poly" in Alice's model
    And the new POI has points (0, 0) (1, 0) (1, 1) (0, 1) in Alice's model

  @UI-33g @mapping @ui
  Scenario: The room tool's size starts at 4 by 3 squares
    When Alice selects the room tool
    Then the popover shows w "4"
    And the popover shows h "3"

  @UI-33g @mapping @ui
  Scenario: The POI tool's size starts at half a square
    When Alice selects the POI tool
    Then the popover shows w "0.5"
    And the popover shows h "0.5"

  @UI-26 @UI-33g @mapping @ui
  Scenario: A placed POI takes the POI tool's typed size
    Given Alice turned snapping off
    And Alice selected the POI tool
    And Alice typed width 2 in the popover
    And Alice typed height 1 in the popover
    When Alice clicks (133, 147) with the POI tool
    Then Alice's model contains a POI at (123, 142) sized 20 by 10

  @UI-26 @UI-33b @UI-33c @poikinds @mapping @ui
  Scenario: The POI tool places an ellipse of its typed size
    Given Alice turned snapping off
    And Alice selected the POI tool
    And Alice picked shape "ellipse" in the popover
    And Alice typed width 2 in the popover
    And Alice typed height 1 in the popover
    When Alice clicks (133, 147) with the POI tool
    Then the new POI has shape "ellipse" in Alice's model
    And Alice's model contains a POI at (123, 142) sized 20 by 10

  @UI-33c @mapping @ui
  Scenario: A dragged room ignores the room tool's size
    Given Alice selected the room tool
    And Alice typed width 6 in the popover
    When Alice drags a box with the room tool from (100, 100) to (200, 160)
    Then Alice's model contains a room at (100, 100) sized 100 by 60

  @UI-33h @mapping @ui
  Scenario: A non-positive tool size is refused
    Given Alice selected the room tool
    When Alice types width 0 in the popover
    Then the popover shows w "4"
    And Alice sent no op during the gesture

  @UI-33h @ui
  Scenario: A refused tool size shows no notice
    Given the chamber's square scale is "5 ft"
    And Alice selected the room tool
    When Alice types width 0 in the popover
    Then the popover shows w "20"
    And Alice has no notices

  @UI-33d @mapping @ui
  Scenario: Resizing a selected room leaves the room tool's size
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    And Alice typed width 8 in the popover
    When Alice selects the room tool
    Then the popover shows w "4"

  @UI-33d @UI-100 @mapping @ui
  Scenario: An unsent tool size leaves the next tool's size
    Given Alice selected the room tool
    And Alice typed width 99 in the popover without committing
    When Alice selects the POI tool
    Then the popover shows w "0.5"

  @UI-100 @mapping @ui
  Scenario: An unsent tool size stays with its tool
    Given Alice selected the room tool
    And Alice typed width 99 in the popover without committing
    When Alice selects the select tool
    And Alice selects the room tool
    Then the popover shows w "99"

  @UI-33e @UI-100 @mapping @ui
  Scenario: An unsent tool size leaves the selected room unchanged
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    And Alice selected the room tool
    And Alice typed width 99 in the popover without committing
    When Alice selects the select tool
    Then Alice sent no op during the gesture
    When Alice selects the room tool
    Then the popover shows w "99"

  @HEX-2 @UI-100 @mapping @hex @ui
  Scenario: An unsent hex size stays with the hex tool
    Given Alice selected the hex tool
    And Alice typed size 55 in the popover without committing
    When Alice selects the room tool
    And Alice selects the hex tool
    Then Alice's hex options show "flat-top" at size "55" with fill "#d9d2c3"

  @UI-2b @UI-100b @mapping @ui
  Scenario: An unsent size reaches its room when a tool is chosen
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    And Alice typed width 8 in the popover without committing
    When Alice selects the room tool
    Then "Hall" has size 80 by 20 in Alice's model
    And Alice sent exactly 1 op during the gesture

  @UI-2b @UI-100b @mapping @ui
  Scenario: An unsent size reaches its room when the pan tool is chosen
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    And Alice typed width 8 in the popover without committing
    When Alice selects the pan tool
    Then "Hall" has size 80 by 20 in Alice's model
    And Alice sent exactly 1 op during the gesture

  @UI-33d @UI-100b @mapping @ui
  Scenario: An unsent room size leaves the room tool's size
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    And Alice typed width 8 in the popover without committing
    When Alice selects the room tool
    Then the popover shows w "4"

  @UI-29 @UI-100b @mapping @ui
  Scenario: An unsent label reaches its object when a tool is chosen
    Given a valid room "Thing"
    And Alice selected "Thing"
    And Alice filled label "Gate" in the popover without committing
    When Alice selects the room tool
    Then "Thing" has label "Gate" in Alice's model
    And Alice sent exactly 1 op during the gesture

  @UI-33b @poiicons @mapping @ui
  Scenario Outline: A tool shape without a box hides the size
    Given Alice selected the <tool> tool
    When Alice picks shape "<shape>" in the popover
    Then the popover shows only <options>

    Examples:
      | tool | shape | options              |
      | room | poly  | "shape, color"       |
      | POI  | point | "shape, icon, color" |
      | POI  | poly  | "shape, icon, color" |

  @UI-22 @UI-33 @UI-47c @mapping @ui
  Scenario: A color chosen for a tool joins the recent colors
    Given Alice selected the room tool
    When Alice picks the fill color "#aa0000" in the popover
    Then Alice's swatches are "#aa0000" followed by pastel swatches

  @UI-22d @UI-33 @mapping @ui
  Scenario: The tool options' default swatch restores the kind's default color
    Given Alice selected the POI tool
    And Alice picked the fill color "#aa0000" in the popover
    And Alice clicked the default color swatch
    When Alice clicks (150, 150) with the POI tool
    Then the new POI has color "#c9a66b" in Alice's model

  @UI-34 @ui
  Scenario: Copying an object sends nothing
    Given a note "A" at (100, 100) sized 40 by 40
    And Alice selected "A"
    When Alice presses Ctrl+C
    Then Alice sent no op during the gesture

  @UI-34d @ui
  Scenario: A paste centers the copy on the pointer
    Given an ellipse room "Hall" at (40, 40) sized 40 by 20
    And Alice selected "Hall"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (150, 120)
    Then the new room is at (130, 110) in Alice's model
    And the new room has shape "ellipse" in Alice's model

  @UI-34c @ui
  Scenario: Copying with nothing selected keeps the earlier copy
    Given a note "A" at (40, 40) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+C
    And Alice clicked (200, 150) with the select tool
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then the new note has size 40 by 40 in Alice's model

  @UI-34e @ui
  Scenario: A paste snaps to the grid
    Given a note "A" at (40, 40) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (153, 127)
    Then the new note is at (130, 110) in Alice's model

  @UI-34e @ui
  Scenario: A paste inside a room joins that room
    Given a rect room "Hall" at (100, 40) sized 120 by 120
    And a note "A" at (10, 10) sized 20 by 20
    And Alice selected "A"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (160, 100)
    Then the new note is a child of "Hall" in Alice's model

  @UI-34e @ROOM-2b @ui
  Scenario: A line pasted inside a room becomes its child
    Given a rect room "Hall" at (100, 40) sized 120 by 120
    And a line "Rope" from (10, 10) to (50, 10)
    And Alice selected "Rope"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (160, 100)
    Then the new line is a child of "Hall" in Alice's model

  @UI-34f @ui
  Scenario: A paste with the pointer off the board lands beside the original
    Given a note "A" at (100, 100) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+C
    And Alice moved the pointer off the board
    When Alice presses Ctrl+V
    Then the new note is at (110, 110) in Alice's model

  @UI-34g @ui
  Scenario: A paste with nothing copied sends nothing
    Given a note "A" at (40, 40) sized 40 by 40
    And Alice selected "A"
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then Alice sent no op during the gesture

  @UI-34h @ui
  Scenario: A pasted object becomes the selection
    Given a note "A" at (40, 40) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then the selection is the new note

  @UI-34i @SYNC-12 @ui
  Scenario: A pasted room brings its contents
    Given a rect room "Hall" at (20, 20) sized 60 by 60
    And a note "A" at (10, 10) sized 20 by 20 inside "Hall"
    And Alice selected "Hall"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (150, 110)
    Then Alice sent exactly 1 op during the gesture
    And the new room is at (120, 80) in Alice's model
    And the new note is a child of the new room in Alice's model
    And the new note is at (10, 10) in Alice's model

  @UI-34i @ui
  Scenario: A pasted room brings the lines inside it
    Given a rect room "Hall" at (20, 20) sized 60 by 60
    And a note "A" at (10, 10) sized 20 by 20 inside "Hall"
    And a line "Rope" from "A" to "Hall" inside "Hall"
    And Alice selected "Hall"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (150, 110)
    Then the new line is a child of the new room in Alice's model

  @UI-34h @UI-34i @ui
  Scenario: A pasted room becomes the selection without its contents
    Given a rect room "Hall" at (20, 20) sized 60 by 60
    And a note "A" at (10, 10) sized 20 by 20 inside "Hall"
    And Alice selected "Hall"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (150, 110)
    Then the selection is the new room

  @UI-34j @ui
  Scenario: A pasted line comes detached
    Given a note "A" at (40, 40) sized 20 by 20
    And a straight line "Rope" from "A" to (150, 50)
    And Alice selected "Rope"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (100, 130)
    Then the new line's ends are at (50, 130) and (150, 130)
    And the first end of the new line is Free in Alice's model

  @UI-34k @ui
  Scenario: Undo removes a pasted room with its contents
    Given a rect room "Hall" at (20, 20) sized 60 by 60
    And a note "A" at (10, 10) sized 20 by 20 inside "Hall"
    And Alice selected "Hall"
    And Alice pressed Ctrl+C
    And Alice pressed Ctrl+V with the pointer at (150, 110)
    When Alice presses undo
    Then Alice's model holds 2 objects

  @UI-34k @ui
  Scenario: Each paste of a copy adds a new object
    Given a note "A" at (40, 40) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+C
    And Alice pressed Ctrl+V with the pointer at (150, 100)
    When Alice presses Ctrl+V with the pointer at (200, 100)
    Then Alice's model holds 3 objects

  @UI-34l @ui
  Scenario: Ctrl+V while editing a note pastes no object
    Given a note "A" at (100, 100) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+C
    And Alice opened "A" for editing
    When Alice presses Ctrl+V
    Then Alice sent no op during the gesture

  @UI-34l @ui
  Scenario: Ctrl+V while editing a note pastes no image
    Given a note "A" at (100, 100) sized 40 by 40
    And Alice has a 400 by 200 image on the clipboard
    And Alice opened "A" for editing
    When Alice presses Ctrl+V
    Then Alice sent no upload during the gesture

  @UI-34m @ui
  Scenario: A copy outlasts a reload
    Given a note "A" at (40, 40) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+C
    And Alice reloaded the page
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then the new note is at (130, 80) in Alice's model

  @UI-34m @ui
  Scenario: An image copied after an object is pasted instead of it
    Given a note "A" at (40, 40) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+C
    And Alice has a 400 by 200 image on the clipboard
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then Alice's model contains an image

  @UI-34m @ui
  Scenario: An object copied after an image is pasted instead of it
    Given Alice has a 400 by 200 image on the clipboard
    And a note "A" at (40, 40) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then Alice sent no upload during the gesture
    And the new note is at (130, 80) in Alice's model

  @UI-34n @ui
  Scenario: A copied note pastes into another chamber
    Given a note "A" at (40, 40) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+C
    And Alice moved to another chamber
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then the new note is at (130, 80) in Alice's model

  @UI-34n @ui
  Scenario: A copied image is refused in another chamber
    Given an image "Map" on the board
    And Alice selected "Map"
    And Alice pressed Ctrl+C
    And Alice moved to another chamber
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then Alice sent no op during the gesture
    And Alice has 1 notice

  @UI-34n @ui
  Scenario: A copied room holding an image is refused in another chamber
    Given a rect room "Hall" at (20, 20) sized 60 by 60
    And Alice uploaded a 300 by 200 red PNG
    And an image "Map" referencing that upload at (10, 10) sized 30 by 20 inside "Hall"
    And Alice selected "Hall"
    And Alice pressed Ctrl+C
    And Alice moved to another chamber
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then Alice sent no op during the gesture
    And Alice has 1 notice

  @UI-35 @UI-51 @ui
  Scenario: The top bar holds the help button
    Then Alice's top bar has a help button
    And the toolbar has no help, undo or redo button

  @UI-35 @ui
  Scenario: The help button opens the help
    When Alice clicks the help button
    Then the help is open

  @UI-35 @ui
  Scenario: The help explains dropping an image
    When Alice clicks the help button
    Then the help explains that dropping an image file on the canvas adds it

  @UI-35 @ui
  Scenario: The help explains pasting an image
    When Alice clicks the help button
    Then the help explains that pasting an image adds it

  @UI-97 @ui
  Scenario: Esc clears selection without changing the active tool
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice selected the room tool
    When Alice presses Esc
    Then nothing is selected
    And the room tool is active
    And Alice sent no op during the gesture

  @UI-97c @PRES-2d @ui
  Scenario: Holding Esc over the open roster keeps the polygon being drawn
    Given Alice selected the room tool
    And Alice picked shape "poly" in the popover
    And Alice clicked points (40, 40), (140, 40), and (90, 140) with the room tool
    And Alice opened the roster
    When Alice holds the Esc key down until it repeats
    Then Alice's roster is closed
    And Alice is drawing a polygon through (40, 40) (140, 40) (90, 140)

  @UI-35 @UI-97 @ui
  Scenario: Esc closes the help
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    And Alice opened the help
    When Alice presses Esc
    Then the help is closed
    And the selection is still "A"

  @UI-35 @ui
  Scenario: The close button closes the help
    Given Alice opened the help
    When Alice clicks the help's close button
    Then the help is closed

  @UI-84 @ui
  Scenario: The help shows the build's version
    When Alice clicks the help button
    Then the help shows the server's version

  @UI-35b @UI-97 @ui
  Scenario Outline: The help lists a shortcut
    When Alice clicks the help button
    Then the help lists <keys> for <action>

    Examples:
      | keys             | action                   |
      | 1                | pan tool                 |
      | 2                | select tool              |
      | 3                | room tool                |
      | R                | frame tool               |
      | Q                | POI tool                 |
      | W                | note tool                |
      | E                | line tool                |
      | A                | beckon tool              |
      | X                | snap to grid             |
      | Space-drag       | pan the view             |
      | middle-drag      | pan the view             |
      | right-drag       | pan the view             |
      | wheel            | zoom                     |
      | Delete           | delete the selection     |
      | Backspace        | delete the selection     |
      | Shift            | keep the tool            |
      | Enter            | finish the polygon       |
      | Esc              | abandon the polygon      |
      | Enter            | open the note page       |
      | Esc              | finish editing the note  |
      | Esc              | clear the selection      |
      | Ctrl/Cmd+Z       | undo                     |
      | Ctrl/Cmd+Shift+Z | redo                     |
      | Ctrl/Cmd+C       | copy                     |
      | Ctrl/Cmd+V       | paste                    |
      | Ctrl/Cmd+D       | duplicate                |

    @ruler
    Examples: Ruler shortcut
      | keys | action     |
      | Z    | ruler tool |

  @UI-34d @ui
  Scenario: Pasting several objects keeps their arrangement
    Given a note "A" at (20, 20) sized 20 by 20
    And a note "B" at (60, 20) sized 20 by 20
    And Alice selected "A, B"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then a note exists at (120, 90) in Alice's model
    And a note exists at (160, 90) in Alice's model

  @UI-34 @SYNC-12 @ui
  Scenario: A paste of several objects sends one op
    Given a note "A" at (20, 20) sized 20 by 20
    And a note "B" at (60, 20) sized 20 by 20
    And Alice selected "A, B"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then Alice sent exactly 1 op during the gesture

  @UI-34e @ui
  Scenario: A paste of several objects snaps the first copied object
    Given a note "A" at (20, 20) sized 20 by 20
    And a note "B" at (63, 20) sized 20 by 20
    And Alice selected "A, B"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (153, 104)
    Then a note exists at (120, 90) in Alice's model
    And a note exists at (163, 90) in Alice's model

  @UI-34h @ui
  Scenario: Pasted objects become the selection
    Given a note "A" at (20, 20) sized 20 by 20
    And a note "B" at (60, 20) sized 20 by 20
    And Alice selected "A, B"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then the selection is the 2 new notes

  @UI-34o @ui
  Scenario: A line between copied objects stays attached to their copies
    Given a note "A" at (20, 20) sized 20 by 20
    And a note "B" at (100, 20) sized 20 by 20
    And a straight line "Rope" from "A" to "B"
    And Alice selected "A, B, Rope"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (100, 120)
    Then both ends of the new line are attached to new notes in Alice's model

  @UI-34p @ui
  Scenario: A child copied with its room is pasted once
    Given a rect room "Hall" at (20, 20) sized 60 by 60
    And a note "A" at (10, 10) sized 20 by 20 inside "Hall"
    And Alice selected "Hall, A"
    And Alice pressed Ctrl+C
    When Alice presses Ctrl+V with the pointer at (150, 110)
    Then Alice's model holds 4 objects

  @UI-48 @ui
  Scenario: Duplicating a selection adds a copy of each object
    Given a note "A" at (100, 100) sized 40 by 40
    And a note "B" at (200, 100) sized 40 by 40
    And Alice selected "A, B"
    When Alice presses Ctrl+D
    Then Alice's model holds 4 objects
    And a note exists at (110, 110) in Alice's model
    And a note exists at (210, 110) in Alice's model

  @UI-48 @ui
  Scenario: A duplicate keeps the original's shape
    Given an ellipse room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    When Alice presses Ctrl+D
    Then the new room has shape "ellipse" in Alice's model
    And the new room is at (110, 110) in Alice's model

  @UI-48 @ui
  Scenario: A duplicated room brings its children
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    And a note "A" at (10, 10) sized 20 by 20 inside "Hall"
    And Alice selected "Hall"
    When Alice presses Ctrl+D
    Then Alice sent exactly 1 op during the gesture
    And the new room is at (110, 110) in Alice's model
    And the new note is a child of the new room in Alice's model
    And the new note is at (10, 10) in Alice's model

  @UI-48 @ui
  Scenario: A duplicated room brings the lines inside it
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    And a note "A" at (10, 10) sized 20 by 20 inside "Hall"
    And a line "Rope" from "A" to "Hall" inside "Hall"
    And Alice selected "Hall"
    When Alice presses Ctrl+D
    Then the new line is a child of the new room in Alice's model

  @UI-48 @ui
  Scenario: A line between duplicated objects stays attached to their copies
    Given a note "A" at (20, 20) sized 20 by 20
    And a note "B" at (100, 20) sized 20 by 20
    And a straight line "Rope" from "A" to "B"
    And Alice selected "A, B, Rope"
    When Alice presses Ctrl+D
    Then both ends of the new line are attached to new notes in Alice's model

  @UI-48 @ui
  Scenario: Duplicating with nothing selected sends no op
    Given a note "A" at (100, 100) sized 40 by 40
    When Alice presses Ctrl+D
    Then Alice sent no op during the gesture

  @UI-48b @ui
  Scenario: Duplicating leaves the clipboard unchanged
    Given a note "A" at (40, 40) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+C
    And a note "B" at (100, 40) sized 60 by 60
    And Alice selected "B"
    When Alice presses Ctrl+D
    And Alice presses Ctrl+V with the pointer at (200, 140)
    Then the new note has size 40 by 40 in Alice's model

  @UI-48c @ui
  Scenario: A duplicate lands beside the original
    Given a note "A" at (100, 100) sized 40 by 40
    And Alice selected "A"
    When Alice presses Ctrl+D
    Then the new note is at (110, 110) in Alice's model

  @UI-48d @ui
  Scenario: A duplicate snaps to the grid
    Given a note "A" at (103, 107) sized 40 by 40
    And Alice selected "A"
    When Alice presses Ctrl+D
    Then the new note is at (110, 120) in Alice's model

  @UI-48d @ui
  Scenario: A duplicate inside a room joins that room
    Given a rect room "Hall" at (200, 100) sized 200 by 200
    And a note "A" at (250, 150) sized 40 by 40
    And Alice selected "A"
    When Alice presses Ctrl+D
    Then the new note is a child of "Hall" in Alice's model

  @UI-48d @ui
  Scenario: Duplicating several objects snaps the first copied object
    Given a note "A" at (100, 100) sized 40 by 40
    And a note "B" at (203, 100) sized 40 by 40
    And Alice selected "A, B"
    When Alice presses Ctrl+D
    Then a note exists at (110, 110) in Alice's model
    And a note exists at (213, 110) in Alice's model

  @UI-48e @ui
  Scenario: Duplicated objects become the selection
    Given a note "A" at (100, 100) sized 40 by 40
    And a note "B" at (200, 100) sized 40 by 40
    And Alice selected "A, B"
    When Alice presses Ctrl+D
    Then the selection is the 2 new notes

  @UI-48e @ui
  Scenario: A duplicated room becomes the selection without its contents
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    And a note "A" at (10, 10) sized 20 by 20 inside "Hall"
    And Alice selected "Hall"
    When Alice presses Ctrl+D
    Then the selection is the new room

  @UI-48f @ui
  Scenario: Undo removes a duplicate with its contents
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    And a note "A" at (10, 10) sized 20 by 20 inside "Hall"
    And Alice selected "Hall"
    And Alice pressed Ctrl+D
    When Alice presses undo
    Then Alice's model holds 2 objects

  @UI-48f @ui
  Scenario: Each duplicate of the same selection adds new objects
    Given a note "A" at (100, 100) sized 40 by 40
    And Alice selected "A"
    And Alice pressed Ctrl+D
    When Alice presses Ctrl+D
    Then Alice's model holds 3 objects

  @UI-48g @ui
  Scenario: Ctrl+D while editing a note duplicates no object
    Given a note "A" at (100, 100) sized 40 by 40
    And Alice selected "A"
    And Alice opened "A" for editing
    When Alice presses Ctrl+D
    Then Alice sent no op during the gesture

  @UI-36 @ui
  Scenario: A drag on empty board selects the objects inside
    Given a note "A" at (100, 100) sized 40 by 40
    And a note "B" at (200, 100) sized 40 by 40
    And a note "C" at (400, 100) sized 40 by 40
    When Alice drags from (80, 80) to (260, 160)
    Then the selection is "A, B"

  @UI-36 @ui
  Scenario: An object partly inside the rectangle stays unselected
    Given a note "A" at (100, 100) sized 40 by 40
    And a note "B" at (200, 100) sized 40 by 40
    When Alice drags from (80, 80) to (220, 160)
    Then the selection is "A"

  @UI-36 @ui
  Scenario: A drag around nothing clears the selection
    Given a note "A" at (40, 40) sized 40 by 40
    And Alice selected "A"
    When Alice drags from (150, 100) to (200, 150)
    Then nothing is selected

  @UI-36b @ui
  Scenario: A shift-drag on empty board adds to the selection
    Given a note "A" at (20, 20) sized 20 by 20
    And a note "B" at (100, 20) sized 20 by 20
    And Alice selected "A"
    When Alice shift-drags from (90, 10) to (130, 50)
    Then the selection is "A, B"

  @UI-37 @ui
  Scenario: Dragging a selected object moves the whole selection
    Given a note "A" at (20, 20) sized 20 by 20
    And a note "B" at (70, 20) sized 20 by 20
    And Alice selected "A, B"
    When Alice drags "A" so its anchor lands at (20, 100)
    Then "B" is at (70, 100) in Alice's model

  @UI-37b @ui
  Scenario: Dragging an unselected object moves it alone
    Given a note "A" at (20, 20) sized 20 by 20
    And a note "B" at (70, 20) sized 20 by 20
    And a note "C" at (120, 20) sized 20 by 20
    And Alice selected "A, B"
    When Alice drags "C" so its anchor lands at (120, 100)
    Then "A" is at (20, 20) in Alice's model
    And the selection is "C"

  @UI-37c @mapping @ui
  Scenario: A group move snaps the dragged object
    Given a note "A" at (20, 20) sized 20 by 20
    And a note "B" at (63, 20) sized 20 by 20
    And Alice selected "A, B"
    When Alice drags "A" so its anchor lands at (53, 107)
    Then "A" is at (50, 110) in Alice's model
    And "B" is at (93, 110) in Alice's model

  @UI-37d @poikinds @mapping @ui
  Scenario: A group move snaps no POI to a room's outline
    Given a rect room "Hall" at (20, 20) sized 80 by 80
    And a POI "Gate" at (152, 20) sized 10 by 10
    And a note "A" at (200, 20) sized 20 by 20
    And Alice selected "A, Gate"
    When Alice drags "A" so its anchor lands at (140, 20)
    Then Alice's render list has the first corner of "Gate" at (92, 20)

  @UI-37e @mapping @ui
  Scenario: A child moves with its selected room
    Given a rect room "Hall" at (20, 20) sized 60 by 60
    And a note "A" at (10, 10) sized 20 by 20 inside "Hall"
    And Alice selected "Hall, A"
    When Alice drags "Hall" so its anchor lands at (120, 60)
    Then "A" is at (10, 10) in Alice's model
    And "A" is a child of "Hall" in Alice's model

  @UI-37e @curves @ui
  Scenario: A line inside a moved room gets no patch of its own
    Given a rect room "Hall" at (20, 20) sized 60 by 60
    And a line "Rope" anchored at (10, 10) from (10, 10) to (50, 10) bending at (30, 40) inside "Hall"
    And Alice selected "Hall, Rope"
    When Alice drags "Hall" so its anchor lands at (120, 60)
    Then Alice sent exactly 1 op during the gesture

  @UI-37e @mapping @ui
  Scenario: A group move leaves a fully attached line unpatched
    Given a note "A" at (20, 20) sized 20 by 20
    And a note "B" at (100, 20) sized 20 by 20
    And a straight line "Rope" from "A" to "B"
    And Alice selected "A, B, Rope"
    When Alice drags "A" so its anchor lands at (20, 100)
    Then Alice's last op sent is a batch of 2 updates

  @UI-37f @mapping @ui
  Scenario: A group move parents each object where it lands
    Given a rect room "Hall" at (120, 20) sized 80 by 60
    And a note "A" at (20, 100) sized 10 by 10
    And a note "B" at (20, 40) sized 10 by 10
    And Alice selected "A, B"
    When Alice drags "A" so its anchor lands at (140, 120)
    Then "B" is a child of "Hall" in Alice's model
    And "A" has no parent in Alice's model

  @UI-76 @ui
  Scenario: A touch drag pans with the pan tool
    Given Alice switched her board to touch emulation
    And Alice selected the pan tool
    When Alice touch-drags the view by (96, 64) screen pixels
    Then the view origin moved by (96, 64) screen pixels
    And Alice sent no op during the gesture

  @UI-76 @ui
  Scenario: A touch drag resizes a note
    Given Alice switched her board to touch emulation
    And a note "Scrap" at (100, 100) sized 40 by 40
    And Alice selected "Scrap"
    When Alice touch-drags the bottom-right handle of "Scrap" to (160, 150)
    Then "Scrap" has size 60 by 50 in Alice's model

  @UI-76 @ui
  Scenario: A tap selects an object
    Given Alice switched her board to touch emulation
    And a note "A" at (10, 10) sized 40 by 40
    When Alice taps "A"
    Then the selection is "A"

  @UI-76 @ui
  Scenario: A touch drag moves an object
    Given Alice switched her board to touch emulation
    And Alice turned snapping off
    And a note "A" at (10, 10) sized 40 by 40
    When Alice touch-drags "A" by (20, 12) screen pixels
    Then "A" is at (15, 13) in Alice's model

  @UI-76 @ui
  Scenario: A touch drag draws a room
    Given Alice switched her board to touch emulation
    When Alice touch-drags a box with the room tool from (100, 100) to (200, 160)
    Then Alice sent exactly 1 op during the gesture
    And Alice's model contains a room at (100, 100) sized 100 by 60

  @UI-76 @ui
  Scenario: A touch drag selects an object by marquee
    Given Alice switched her board to touch emulation
    And a note "A" at (10, 10) sized 40 by 40
    When Alice touch-drags from (0, 0) to (60, 60)
    Then the selection is "A"

  @UI-77b @ui
  Scenario: The zoom buttons multiply and undo the zoom at the canvas centre
    Given Alice recorded the world point at the canvas centre
    When Alice clicks the "zoom +" button
    Then Alice's zoom is 1.25
    And the world point at Alice's canvas centre is unchanged
    When Alice clicks the "zoom -" button
    Then Alice's zoom is 100%
    And the world point at Alice's canvas centre is unchanged

  @UI-77b @ui
  Scenario: A touch tap on zoom + zooms the view
    Given Alice switched her board to touch emulation
    When Alice taps the "zoom +" button
    Then Alice's zoom is 1.25

  @UI-77c @ui
  Scenario: Repeated taps clamp the zoom at both limits
    Given Alice recorded the world point at the canvas centre
    When Alice clicks the "zoom +" button 10 times
    Then Alice's zoom is 8
    And the world point at Alice's canvas centre is unchanged
    When Alice clicks the "zoom -" button 20 times
    Then Alice's zoom is 0.1
    And the world point at Alice's canvas centre is unchanged

  @UI-78 @SYNC-16e @ui
  Scenario: A discarded add leaves no mark
    Given a note "Scrap" at (40, 40)
    And Alice's event stream is paused
    And Alice's op requests are held
    When Alice drags "Scrap" to (100, 120)
    And Alice clicks (250, 100) with the POI tool
    And Alice deletes the selection
    Then Alice's board marks only "Scrap"
    And Alice's unconfirmed chip reads "1 unconfirmed"

  @ruler @UI-98b @ui
  Scenario: Bare Z chooses the ruler
    Given Alice selected the select tool
    When Alice presses the Z key
    Then the ruler tool is active

  @ruler @UI-98 @UI-1e @ui
  Scenario: The ruler button shows the Z key
    Then the ruler tool button shows the key Z

  @ruler @UI-98 @UI-35b @ui
  Scenario: The help lists Z for the ruler
    When Alice clicks the help button
    Then the help lists Z for ruler tool

  @ruler @UI-98 @ui
  Scenario: The ruler button shows its pressed state
    When Alice selects the ruler tool
    Then Alice's ruler button is pressed
    When Alice selects the select tool
    Then Alice's ruler button is unpressed

  @ruler @UI-98b @ui
  Scenario Outline: A modified Z does not choose the ruler
    Given Alice selected the select tool
    When Alice presses <modifier>+Z
    Then the select tool is active

    Examples:
      | modifier |
      | Shift    |
      | Alt      |
      | Cmd      |

  @UI-1d @ruler @UI-98b @ui
  Scenario: Z typed in a note leaves the tool unchanged
    Given Alice selected the select tool
    And a note "A" at (10, 10) sized 40 by 40
    And Alice opened "A" for editing
    When Alice presses the Z key
    Then the select tool is active

  @ruler @UI-98b @ui
  Scenario: A repeated Z does not choose the ruler
    Given Alice selected the select tool
    When Alice holds the Z key down
    Then the ruler tool is active
    When Alice selects the select tool
    And Alice repeats the held Z key
    And Alice releases the Z key
    Then the select tool is active

  @ruler @UI-98c @ui
  Scenario: The ruler tracks a live measurement
    Given Alice selected the ruler tool
    When Alice clicks (100, 100) with the ruler tool
    And Alice moves the pointer to (143, 124)
    Then Alice's ruler measurement runs from (105, 105) to (145, 125) and reads "4.48 sq"

  @ruler @UI-98c @ui
  Scenario: A completed measure returns to Select
    Given Alice selected the ruler tool
    When Alice clicks (100, 100) with the ruler tool
    And Alice moves the pointer to (140, 100)
    When Alice clicks (140, 100) with the ruler tool
    Then the select tool is active
    And Alice has no active ruler measurement

  @ruler @UI-98c @ui
  Scenario: Shift keeps the ruler ready
    Given Alice selected the ruler tool
    When Alice clicks (100, 100) with the ruler tool
    And Alice moves the pointer to (140, 100)
    When Alice shift-clicks (140, 100) with the ruler tool
    Then the ruler tool is active
    And Alice has no active ruler measurement

  @ruler @UI-98d @LINE-5 @ui
  Scenario: The topmost object wins for a ruler endpoint
    Given a note "A" at (100, 100) sized 40 by 40
    And a note "B" at (110, 100) sized 40 by 40
    And Alice selected the ruler tool
    When Alice clicks (115, 120) with the ruler tool
    And Alice moves the pointer to (115, 120)
    Then Alice's ruler anchor is the center of "B"
    And Alice's moving ruler endpoint is the center of "B"

  @ruler @UI-98d @LINE-5 @LINE-5b @ui
  Scenario Outline: A ruler endpoint snaps only within five world units of an outline
    Given a note "A" at (100, 100) sized 40 by 40
    And Alice selected the ruler tool
    When Alice clicks (200, 150) with the ruler tool
    When Alice moves the pointer to <pointer>
    Then Alice's moving ruler endpoint is <endpoint>

    Examples:
      | pointer  | endpoint     |
      | (96, 120) | (120, 120)   |
      | (95, 120) | (120, 120)   |
      | (94, 120) | (95, 125)    |

  @ruler @UI-98d @LINE-5 @ui
  Scenario: The nearest eligible outline wins
    Given a note "A" at (100, 100) sized 40 by 40
    And a note "B" at (145, 100) sized 40 by 40
    And Alice selected the ruler tool
    When Alice clicks (200, 150) with the ruler tool
    And Alice moves the pointer to (142, 120)
    Then Alice's moving ruler endpoint is the center of "A"

  @ruler @UI-98d @LINE-5 @ui
  Scenario: A line does not capture a ruler endpoint
    Given a line "Rope" from (100, 105) to (200, 105)
    And Alice selected the ruler tool
    When Alice clicks (50, 50) with the ruler tool
    When Alice moves the pointer to (151, 107)
    Then Alice's moving ruler endpoint is (155, 105)

  @ruler @UI-98d @LINE-5 @ui
  Scenario: A frame does not capture a ruler endpoint
    Given a frame "Keep" at (100, 100) sized 40 by 40
    And Alice selected the ruler tool
    When Alice clicks (50, 50) with the ruler tool
    When Alice moves the pointer to (139, 121)
    Then Alice's moving ruler endpoint is (135, 125)

  @ruler @UI-98d @ui
  Scenario: A free ruler endpoint snaps to the square guide
    Given Alice selected the ruler tool
    When Alice clicks (50, 50) with the ruler tool
    When Alice moves the pointer to (103, 104)
    Then Alice's moving ruler endpoint is (105, 105)

  @ruler @UI-98d @UI-8 @ui
  Scenario: Snapping off leaves a ruler endpoint at the pointer
    Given a note "A" at (100, 100) sized 40 by 40
    And Alice turned snapping off
    And Alice selected the ruler tool
    When Alice clicks (50, 50) with the ruler tool
    When Alice moves the pointer to (117, 113)
    Then Alice's moving ruler endpoint is (117, 113)

  @ruler @UI-98e @UI-97b @HEX-5b @SCALE-12 @ui
  Scenario: Click-away clears a selected hex between ruler guides
    Given a flat hex "Tile" at (100, 100) with size 40
    And Alice selected "Tile"
    And Alice selected the ruler tool
    When Alice clicks (51, 38) with the ruler tool
    And Alice moves the pointer to (203, 154)
    Then nothing is selected
    And Alice's ruler measurement runs from (50, 34.6410) to (205, 155) and reads "19.7 sq"

  @ruler @UI-98e @UI-62 @UI-62b @ui
  Scenario Outline: A snap toggle re-evaluates the moving endpoint
    Given Alice selected the ruler tool
    When Alice clicks (100, 100) with the ruler tool
    And Alice moves the pointer to (113, 117)
    When Alice toggles snap using <control>
    Then Alice's ruler measurement runs from (105, 105) to (113, 117) and reads "1.45 sq"

    Examples:
      | control    |
      | snap button |
      | X key       |

  @ruler @UI-98f @ui
  Scenario Outline: Ruler distance rounds upward to the shown precision
    Given Alice turned snapping off
    And Alice selected the ruler tool
    When Alice clicks the "zoom +" button 10 times
    And Alice clicks (142, 80) with the ruler tool
    And Alice moves the pointer to <end>
    Then Alice's ruler distance reads "<distance>"

    Examples:
      | end              | distance |
      | (179.4375, 80)   | 3.75 sq  |
      | (179.5, 80.25)   | 3.76 sq  |

  @ruler @UI-98g @UI-97 @ui
  Scenario: Esc cancels a ruler measure before idle deselection
    Given a note "A" at (100, 100) sized 40 by 40
    And Alice selected "A"
    And Alice selected the ruler tool
    When Alice clicks (120, 120) with the ruler tool
    When Alice presses Esc
    Then Alice has no active ruler measurement
    And the ruler tool is active
    And the selection is "A"

  @ruler @UI-98g @ui
  Scenario: Changing tools cancels a ruler measure
    Given Alice selected the ruler tool
    When Alice clicks (100, 100) with the ruler tool
    And Alice moves the pointer to (140, 100)
    When Alice selects the pan tool
    Then Alice has no active ruler measurement
    And the pan tool is active

  @ruler @UI-98i @UI-42 @ui
  Scenario: A ruler double-click does not open a note
    Given a note "A" at (50, 50) sized 40 by 40
    And Alice selected the ruler tool
    When Alice double-clicks the canvas at (70, 70)
    Then the select tool is active
    And Alice has no active ruler measurement
    And no note page is open

  @ruler @UI-98h @ui
  Scenario: A ruler measurement is transient to its seat
    Given a board open for Bob in the same chamber
    And Alice noted her model and undo depth
    And Alice selected the ruler tool
    When Alice clicks (100, 100) with the ruler tool
    And Alice moves the pointer to (140, 100)
    Then Alice's model and undo depth are unchanged
    And Alice sent no op during the gesture
    And Bob has no active ruler measurement
    When Alice reloads the page
    Then Alice has no active ruler measurement

  @UI-99 @UI-13d @ui
  Scenario: A slow image read shows a marker at the drop
    Given Alice's image file reads are held
    When Alice drops a 400 by 200 image at (150, 100)
    Then Alice's selection holds the pending image
    And Alice's board shows an image marker at (150, 100)

  @UI-99 @ui
  Scenario: A marker shows 120 ms after the drop
    Given the clock is held for Alice's next image add
    And Alice's image file reads are held
    When Alice drops a 400 by 200 image at (150, 100)
    And 119 ms pass on the held clock
    Then Alice's board shows no image marker
    When 1 ms passes on the held clock
    Then Alice's board shows an image marker at (150, 100)

  @UI-99b @ui
  Scenario: A quick image read shows no marker
    Given Alice's next upload is held
    And the clock is held for Alice's next image add
    And Alice's image file reads are held
    When Alice drops a 400 by 200 image at (150, 100)
    And 119 ms pass on the held clock
    And Alice's held image reads finish
    And 1000 ms pass on the held clock
    Then Alice's selection holds the pending image
    And Alice's board showed no image marker during the gesture

  @UI-99 @UI-99c @ui
  Scenario: A slow image paste shows a marker at the pointer
    Given Alice has a 400 by 200 image on the clipboard
    And Alice's image file reads are held
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then Alice's selection holds the pending image
    And Alice's board shows an image marker at (150, 100)

  @UI-99c @UI-8d @ui
  Scenario: A marker snaps to the half-grid
    Given Alice's image file reads are held
    When Alice drops a 400 by 200 image at (153, 102)
    Then Alice's selection holds the pending image
    And Alice's board shows an image marker at (155, 100)

  @UI-99d @ui
  Scenario: A marker keeps its size on screen when the view zooms
    Given Alice's image file reads are held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    And Alice recorded the on-screen size of "the pending image"
    When Alice clicks the "zoom +" button 3 times
    Then "the pending image" is as large on Alice's screen as before

  @UI-99e @ui
  Scenario: A dropped image's marker hangs from its point
    Given Alice's image file reads are held
    When Alice drops a 400 by 200 image at (150, 100)
    Then Alice's selection holds the pending image
    And Alice's image marker has its top-left corner at (150, 100)

  @UI-99e @ui
  Scenario: A pasted image's marker is centered on its point
    Given Alice has a 400 by 200 image on the clipboard
    And Alice's image file reads are held
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then Alice's selection holds the pending image
    And Alice's image marker is centered at (150, 100)

  @UI-99f @ui
  Scenario: A click selects a marker
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice's image file reads are held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    And Alice selected "A"
    When Alice clicks "the pending image"
    Then the selection is "the pending image"

  @UI-99g @ui
  Scenario: Dragging a marker moves its point
    Given Alice's image file reads are held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice drags the pending image by (22, 31)
    Then Alice's board shows an image marker at (170, 130)
    And Alice sent no op during the gesture

  @UI-99i @ui
  Scenario: A box arriving mid-drag keeps following the pointer
    Given Alice's next upload is held
    And Alice's image file reads are held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice holds the pending image dragged by (20, 30) without releasing
    And Alice's held image reads finish
    And Alice moves the held pointer by (10, 10)
    And Alice releases the mouse
    Then Alice's pending image is at (180, 140) sized 100 by 50

  @UI-99j @ui
  Scenario: A marker shows its label below it
    Given Alice's image file reads are held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice types label "Cellar" in the popover
    Then Alice's render list hangs the label block of "the pending image" below its box

  @UI-99k @ui
  Scenario: A selected marker shows no handles
    Given Alice's image file reads are held
    When Alice drops a 400 by 200 image at (150, 100)
    Then Alice's selection holds the pending image
    And Alice's board shows no handles

  @UI-99l @UI-13d @ui
  Scenario: A marker pulses
    Given Alice's image file reads are held
    When Alice drops a 400 by 200 image at (150, 100)
    Then Alice's selection holds the pending image
    And Alice's image marker pulses

  @UI-99l @ui
  Scenario: A marker holds still under reduced motion
    Given Alice's browser asks for reduced motion
    And Alice's image file reads are held
    When Alice drops a 400 by 200 image at (150, 100)
    Then Alice's selection holds the pending image
    And Alice's image marker holds still

  @UI-70c @UI-71f @UI-74e @ui
  Scenario: A marker counts as unconfirmed
    Given Alice's image file reads are held
    When Alice drops a 300 by 200 image at (150, 100)
    Then Alice's selection holds the pending image
    And Alice's unconfirmed chip reads "1 unconfirmed"
    And Alice's board marks "the pending image" as changed

  @UI-99h @ui
  Scenario: A slow image read ends in its box
    Given Alice's next upload is held
    And Alice's image file reads are held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice's held image reads finish
    Then Alice's pending image is at (150, 100) sized 100 by 50
    And the selection is "the pending image"

  @UI-99h @ui
  Scenario: A slow image paste ends centered on the pointer
    Given Alice has a 400 by 200 image on the clipboard
    And Alice's next upload is held
    And Alice's image file reads are held
    And Alice pressed Ctrl+V with the pointer at (150, 100)
    And Alice's selection holds the pending image
    When Alice's held image reads finish
    Then Alice's pending image is at (100, 75) sized 100 by 50

  @UI-99h @UI-99g @ui
  Scenario: A moved marker's image lands at its new point
    Given Alice's next upload is held
    And Alice's image file reads are held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice drags the pending image by (20, 30)
    And Alice's held image reads finish
    Then Alice's pending image is at (170, 130) sized 100 by 50

  @UI-5l @UI-99h @ui
  Scenario: A label typed on a marker stays with its box
    Given Alice's next upload is held
    And Alice's image file reads are held
    And Alice dropped a 400 by 200 image at (150, 100)
    And Alice's selection holds the pending image
    When Alice types label "Cellar" in the popover
    And Alice's held image reads finish
    And Alice's held upload goes through
    Then "the pending image" has label "Cellar" in Alice's model
    And Alice sent exactly 1 op during the gesture
