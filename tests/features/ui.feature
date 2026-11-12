@interface
Feature: User interface
  Tools and on-screen states of the board.

  Background:
    Given a board open for Alice in a new chamber

  @UI-1 @ui
  Scenario Outline: Each tool can be selected
    When Alice selects the <tool> tool
    Then the <tool> tool is active

    Examples:
      | tool     |
      | select   |
      | pan      |
      | room     |
      | shape    |
      | corridor |
      | note     |
      | door     |
      | image    |

  @UI-1b @ui
  Scenario: The wheel zooms the view
    When Alice scrolls the wheel over the canvas
    Then the zoom level changes

  @UI-1b @ui
  Scenario: The reset control restores the zoom
    Given Alice zoomed the view
    When Alice clicks the zoom reset control
    Then the zoom level is 100%

  @UI-1c @ui
  Scenario Outline: The view pans
    When Alice pans the view using <method>
    Then the view origin changes
    And Alice sent no op during the gesture

    Examples:
      | method        |
      | space-drag    |
      | a middle-drag |

  @UI-2 @ui
  Scenario Outline: Dragging out a box creates one object
    When Alice drags a box with the <tool> tool from (100, 100) to (200, 160)
    Then Alice sent exactly 1 op during the gesture
    And Alice's model contains a <kind> at (100, 100) sized 100 by 60

    Examples:
      | tool  | kind  |
      | room  | room  |
      | shape | shape |

  @UI-2b @ui
  Scenario: The popover edits a room size
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    When Alice types width 80 in the popover
    Then "Hall" has size 80 by 20 in Alice's model

  @UI-2b @ui
  Scenario: The popover changes a room shape
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    When Alice picks shape "hex" in the popover
    Then "Hall" has shape "hex" in Alice's model

  @UI-2b @ui
  Scenario: The popover changes a fill color
    Given a hex shape "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    When Alice picks a fill color in the popover
    Then "Altar" has the chosen color in Alice's model

  @UI-3 @ui
  Scenario: Esc finishes a corridor with one op
    When Alice clicks points (10, 10), (50, 10), and (50, 60) with the corridor tool
    And Alice finishes the corridor with the Esc key
    Then Alice sent exactly 1 op during the gesture
    And the new corridor has 3 points

  @UI-3b @ui
  Scenario: A finishing double-click adds no point
    When Alice clicks points (10, 10), (50, 10), and (50, 60) with the corridor tool
    And Alice double-clicks the last placed point
    Then Alice sent exactly 1 op during the gesture
    And the new corridor has 3 points

  @UI-4 @ui
  Scenario: The note tool places a note in edit mode
    When Alice clicks (100, 100) with the note tool
    Then a note exists at (100, 100) in Alice's model
    And the note editor is open

  @UI-4b @ui
  Scenario: Double-clicking re-opens a note
    Given a note "Scrap" at (100, 100) sized 80 by 40
    When Alice double-clicks "Scrap"
    Then the note editor is open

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
    When Alice double-clicks "Scrap"
    And Alice finishes editing
    Then Alice sent no op during the gesture

  @UI-4c @ui
  Scenario: A drag handle resizes a note
    Given a note "Scrap" at (100, 100) sized 80 by 40
    And Alice selected "Scrap"
    When Alice drags the bottom-right handle of "Scrap" to (260, 200)
    Then "Scrap" has size 160 by 100 in Alice's model

  @UI-5 @ui
  Scenario: Dropping an image uploads it then adds it
    When Alice drops a 300 by 200 image on the canvas
    Then one upload was sent before exactly 1 op
    And Alice's model contains an image

  @UI-7 @ui
  Scenario: A click selects an object
    Given a note "A" at (10, 10) sized 40 by 40
    When Alice clicks "A"
    Then the selection is "A"

  @UI-7 @ui
  Scenario: Shift-click extends the selection
    Given a note "A" at (10, 10) sized 40 by 40
    And a note "B" at (100, 10) sized 40 by 40
    And Alice selected "A"
    When Alice shift-clicks "B"
    Then the selection is "A, B"

  @UI-7b @ui
  Scenario: The Del key deletes with one op per object
    Given a note "A" at (10, 10) sized 40 by 40
    And a note "B" at (100, 10) sized 40 by 40
    And Alice selected "A, B"
    When Alice presses Del
    Then Alice sent exactly 2 ops during the gesture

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

  @UI-8b @ui
  Scenario: A created room snaps to the grid
    When Alice drags a box with the room tool from (103, 104) to (198, 156)
    Then Alice's model contains a room at (100, 100) sized 100 by 60

  @UI-8b @ui
  Scenario: A moved room snaps to the grid
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    When Alice drags "Hall" so its anchor lands at (153, 207)
    Then "Hall" is at (150, 210) in Alice's model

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
    Given a note "Scrap" at (100, 100) sized 80 by 40
    When Alice drags "Scrap" so its anchor lands at (153, 207)
    Then "Scrap" is at (150, 210) in Alice's model

  @UI-8b @ui
  Scenario: A note resize snaps to the grid
    Given a note "Scrap" at (100, 100) sized 80 by 40
    And Alice selected "Scrap"
    When Alice drags the bottom-right handle of "Scrap" to (183, 147)
    Then "Scrap" has size 80 by 50 in Alice's model

  @UI-8b @ui
  Scenario: A corridor endpoint snaps to the grid
    When Alice clicks points (13, 12) and (57, 18) with the corridor tool
    And Alice finishes the corridor with the Esc key
    Then the new corridor's endpoints are at (10, 10) and (60, 20)

  @UI-8b @ui
  Scenario: A dropped image snaps to the grid
    When Alice drops a 300 by 200 image on the canvas at (103, 104)
    Then the new image is at (100, 100) in Alice's model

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

  @UI-9 @ui
  Scenario: Changing the grid in the top bar reaches other members
    Given a board open for Bob in the same chamber
    When Alice sets the grid period to 20 in the top bar
    Then Bob's grid period is 20

  @UI-10 @ui
  Scenario: The share panel shows the link
    When Alice opens the share panel
    Then the share panel shows the chamber URL

  @UI-10 @ui
  Scenario: The share panel withholds the obol
    When Alice opens the share panel
    Then the share panel does not contain the obol

  @UI-10b @ui
  Scenario: The obol is displayed once after creation
    Given a visitor on the landing page
    When the visitor creates a chamber
    Then the obol is displayed
    And a warning says it cannot be shown again

  @UI-10c @ui
  Scenario: The shown obol can be copied
    Given a visitor shown the obol of a new chamber
    When the visitor copies the obol
    Then the clipboard holds the shown obol

  @CHAM-4 @ui
  Scenario: The landing page admits a visitor with the obol alone
    Given a visitor on the landing page
    When the visitor joins with the obol of Alice's chamber
    Then the visitor is on the board of Alice's chamber

  @UI-11 @ui
  Scenario: A failed join shows a message
    Given a visitor on the join form of a chamber
    When the visitor enters a wrong obol
    Then a join failure message is visible

  @CHAM-4h @ui
  Scenario: The join form refuses an obol for another chamber
    Given a visitor on the join form of a chamber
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

  @UI-11 @MEM-2 @ui
  Scenario: A rejected op shows a transient notice
    Given the server will reject Alice's next op
    When Alice places a note "Scrap"
    Then Alice has 1 notice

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

  @UI-14 @ui
  Scenario: A lost soul is asked for a name
    Given a visitor on the join form of a chamber
    When the visitor enters the obol
    Then the name prompt is visible

  @UI-14 @ui
  Scenario: A name given in the prompt reaches the roster
    Given a visitor on the join form of a chamber
    And the visitor entered the obol
    When the visitor answers the name prompt with "Ann"
    Then Alice's roster shows "Alice, Ann"

  @UI-14 @ui
  Scenario: A dismissed prompt keeps the lost-soul name
    Given a visitor on the join form of a chamber
    And the visitor entered the obol
    When the visitor dismisses the name prompt
    Then Alice's roster shows "Alice" and the visitor's lost-soul name

  @UI-14b @ui
  Scenario: A remembered name is applied without a prompt
    Given a visitor who took the name "Ann" in another chamber
    And the visitor is on the join form of Alice's chamber
    When the visitor enters the obol
    Then Alice's roster shows "Alice, Ann"
    And the visitor sees no name prompt

  @UI-14b @ui
  Scenario: A taken remembered name falls back to the prompt
    Given a visitor who took the name "Alice" in another chamber
    And the visitor is on the join form of Alice's chamber
    When the visitor enters the obol
    Then the name prompt is visible

  @UI-14d @ui
  Scenario: The name prompt refuses a taken name
    Given a visitor on the join form of a chamber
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
      | triangle | (200, 100) (300, 220) (100, 220)                                  |
      | hex      | (150, 100) (250, 100) (300, 160) (250, 220) (150, 220) (100, 160) |

  @UI-15 @ui
  Scenario: An ellipse room is inscribed in its box
    Given an ellipse room "Hall" at (100, 100) sized 200 by 120
    Then Alice's render list outlines "Hall" as an ellipse with radii 100 by 60 around (200, 160)

  @UI-15 @ui
  Scenario: A rotated shape turns its outline
    Given a triangle shape "Peak" at (100, 100) sized 200 by 100 with rot 90
    Then Alice's render list outlines "Peak" through (250, 150) (150, 250) (150, 50)

  @UI-15 @ui
  Scenario: A changed shape is redrawn
    Given a rect room "Hall" at (100, 100) sized 200 by 120
    When another member changes the shape of "Hall" to "triangle"
    Then Alice's render list outlines "Hall" through (200, 100) (300, 220) (100, 220)

  @UI-15b @ui
  Scenario: A room shows its label
    Given a rect room "Hall" at (100, 100) sized 200 by 120 labelled "Great Hall"
    Then Alice's render list labels "Hall" with "Great Hall"

  @UI-15b @ui
  Scenario: A relabelled room shows its new label
    Given a rect room "Hall" at (100, 100) sized 200 by 120 labelled "Great Hall"
    When another member relabels "Hall" to "Crypt"
    Then Alice's render list labels "Hall" with "Crypt"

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
    And an image "Map" referencing that upload at (100, 100) sized 600 by 100
    Then Alice's canvas shows red 5 units inside each corner of "Map"

  @UI-1 @mapping @ui
  Scenario: The paintbrush tool can be selected
    When Alice selects the paintbrush tool
    Then the paintbrush tool is active

  @UI-13 @mapping @ui
  Scenario Outline: The test seam exposes the mapping hooks
    Then window.__vtt exposes <member>

    Examples:
      | member      |
      | ghostDoor   |
      | sizeReadout |

  @UI-6 @mapping @ui
  Scenario: The door tool adds a door to an unselected room
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    When Alice clicks the north wall of "Hall" with the door tool
    Then "Hall" has a door numbered 1 in Alice's model

  @UI-6 @mapping @ui
  Scenario: A click just outside a wall adds a door
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    When Alice clicks (130, 92) with the door tool
    Then the north door of "Hall" is at t 0.3 in Alice's model

  @UI-6 @mapping @ui
  Scenario: A click far from any wall adds no door
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    When Alice clicks (130, 70) with the door tool
    Then Alice sent no op during the gesture

  @UI-6c @mapping @ui
  Scenario Outline: A ghost door previews the nearest wall point
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    When Alice hovers (<x>, <y>) with the door tool
    Then Alice's ghost door is on "Hall" at (<gx>, <gy>)

    Examples:
      | x   | y   | gx  | gy  |
      | 130 | 108 | 130 | 100 |
      | 130 | 90  | 130 | 100 |
      | 192 | 150 | 200 | 150 |

  @UI-6c @mapping @ui
  Scenario: No ghost door appears away from walls
    Given a rect room "Hall" at (100, 100) sized 100 by 100
    When Alice hovers (130, 70) with the door tool
    Then Alice shows no ghost door

  @UI-16 @mapping @ui
  Scenario: Dragging with the corridor tool draws a connector
    When Alice drags with the corridor tool from (10, 10) to (100, 60)
    Then Alice sent exactly 1 op during the gesture
    And the new corridor has route "elbow"
    And the new corridor has 2 points

  @UI-16b @mapping @ui
  Scenario: A corridor drawn by clicks is manual
    When Alice clicks points (10, 10), (50, 10), and (50, 60) with the corridor tool
    And Alice finishes the corridor with the Esc key
    Then the new corridor has route "manual"

  @UI-17 @UI-17c @mapping @ui
  Scenario: An elbow joins facing walls with a Z
    Given a rect room "A" at (100, 100) sized 40 by 20
    And a rect room "B" at (300, 200) sized 40 by 20
    And an elbow corridor "Tunnel" from side "E" of "A" at t 0.5 to side "W" of "B" at t 0.5
    Then Alice's render list draws "Tunnel" through (140, 110) (220, 110) (220, 210) (300, 210)

  @UI-17 @UI-17c @mapping @ui
  Scenario: An elbow joins perpendicular walls with an L
    Given a rect room "A" at (100, 100) sized 40 by 20
    And a rect room "B" at (200, 200) sized 40 by 20
    And an elbow corridor "Tunnel" from side "E" of "A" at t 0.5 to side "N" of "B" at t 0.5
    Then Alice's render list draws "Tunnel" through (140, 110) (220, 110) (220, 200)

  @UI-17b @mapping @ui
  Scenario: A free elbow end leaves along the longer axis
    Given a rect room "A" at (100, 100) sized 40 by 20
    And an elbow corridor "Tunnel" from (300, 400) to side "S" of "A" at t 0.5
    Then Alice's render list draws "Tunnel" through (300, 400) (300, 260) (120, 260) (120, 120)

  @UI-17d @mapping @ui
  Scenario: A straight corridor is one segment
    Given a rect room "A" at (100, 100) sized 40 by 20
    And a straight corridor "Tunnel" from (300, 400) to side "S" of "A" at t 0.5
    Then Alice's render list draws "Tunnel" through (300, 400) (120, 120)

  @UI-18 @mapping @ui
  Scenario: The route picker changes a corridor's route
    Given a straight corridor "Tunnel" from (10, 10) to (100, 60)
    And Alice selected "Tunnel"
    When Alice picks route "elbow" in the popover
    Then Alice sent exactly 1 op during the gesture
    And "Tunnel" has route "elbow" in Alice's model

  @UI-18b @mapping @ui
  Scenario: Leaving the manual route drops the middle points
    Given a manual corridor "Tunnel" through (10, 10), (50, 10), and (50, 60)
    And Alice selected "Tunnel"
    When Alice picks route "elbow" in the popover
    Then "Tunnel" has 2 points in Alice's model

  @UI-19 @mapping @ui
  Scenario: A door label is edited in place
    Given a rect room "Hall" at (100, 100) sized 100 by 100 with a north door at t 0.5
    When Alice edits the label of that door typing "Gate"
    And Alice finishes editing
    Then Alice sent exactly 1 op during the gesture
    And Alice's render list labels the door of "Hall" with "Gate"

  @UI-20 @mapping @ui
  Scenario: A room label is edited in place
    Given a rect room "Hall" at (100, 100) sized 200 by 120 labelled "Great Hall"
    When Alice edits the label of "Hall" typing "Crypt"
    And Alice finishes editing
    Then Alice sent exactly 1 op during the gesture
    And Alice's render list labels "Hall" with "Crypt"

  @UI-21 @UI-21b @mapping @ui
  Scenario: Nearby doors with the same number show their room labels
    Given a rect room "Hall" at (100, 100) sized 100 by 100 labelled "Great Hall" with doors:
      | side | t   | n |
      | E    | 0.5 | 1 |
    And a rect room "Crypt" at (230, 100) sized 100 by 100 labelled "Crypt" with doors:
      | side | t   | n |
      | W    | 0.5 | 1 |
    Then Alice's render list labels the door of "Hall" with "Great Hall·1"
    And Alice's render list labels the door of "Crypt" with "Crypt·1"

  @UI-21 @mapping @ui
  Scenario: Nearby doors with the same label show their room labels
    Given a rect room "Hall" at (100, 100) sized 100 by 100 labelled "Great Hall" with doors:
      | side | t   | n | label |
      | E    | 0.5 | 1 | Gate  |
    And a rect room "Crypt" at (230, 100) sized 100 by 100 labelled "Crypt" with doors:
      | side | t   | n | label |
      | W    | 0.5 | 2 | Gate  |
    Then Alice's render list labels the door of "Hall" with "Great Hall·Gate"
    And Alice's render list labels the door of "Crypt" with "Crypt·Gate"

  @UI-21 @mapping @ui
  Scenario: Distant doors with the same number show only their number
    Given a rect room "Hall" at (100, 100) sized 100 by 100 labelled "Great Hall" with doors:
      | side | t   | n |
      | E    | 0.5 | 1 |
    And a rect room "Crypt" at (260, 100) sized 100 by 100 labelled "Crypt" with doors:
      | side | t   | n |
      | W    | 0.5 | 1 |
    Then Alice's render list labels the door of "Hall" with "1"
    And Alice's render list labels the door of "Crypt" with "1"

  @UI-21 @mapping @ui
  Scenario: The clash distance follows the grid period
    Given the grid period is 20
    And a rect room "Hall" at (100, 100) sized 100 by 100 labelled "Great Hall" with doors:
      | side | t   | n |
      | E    | 0.5 | 1 |
    And a rect room "Crypt" at (260, 100) sized 100 by 100 labelled "Crypt" with doors:
      | side | t   | n |
      | W    | 0.5 | 1 |
    Then Alice's render list labels the door of "Hall" with "Great Hall·1"

  @UI-21b @mapping @ui
  Scenario: A clashing door of an unlabelled room shows its text alone
    Given a rect room "Hall" at (100, 100) sized 100 by 100 labelled "Great Hall" with doors:
      | side | t   | n |
      | E    | 0.5 | 1 |
    And a rect room "Crypt" at (230, 100) sized 100 by 100 with doors:
      | side | t   | n |
      | W    | 0.5 | 1 |
    Then Alice's render list labels the door of "Crypt" with "1"
    And Alice's render list labels the door of "Hall" with "Great Hall·1"

  @UI-22 @mapping @ui
  Scenario: A committed color joins the recent colors
    Given a hex shape "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    When Alice picks the fill color "#aa0000" in the popover
    Then Alice's recent colors are "#aa0000"

  @UI-22 @mapping @ui
  Scenario: A recommitted color moves to the front
    Given a hex shape "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    And Alice picked the fill colors "#111111, #222222, #333333" in the popover
    When Alice picks the fill color "#111111" in the popover
    Then Alice's recent colors are "#111111, #333333, #222222"

  @UI-22 @mapping @ui
  Scenario: Recent colors keep the latest 16
    Given a hex shape "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    When Alice picks 17 distinct fill colors in the popover
    Then Alice's recent colors are the last 16 picked, newest first

  @UI-22b @mapping @ui
  Scenario: A swatch applies its color in one click
    Given a hex shape "Altar" at (100, 100) sized 20 by 20
    And a hex shape "Stone" at (200, 100) sized 20 by 20
    And Alice selected "Altar"
    And Alice picked the fill color "#aa0000" in the popover
    And Alice selected "Stone"
    When Alice clicks the swatch "#aa0000"
    Then Alice sent exactly 1 op during the gesture
    And "Stone" has color "#aa0000" in Alice's model

  @UI-22c @mapping @ui
  Scenario: Recent colors survive a reload
    Given a hex shape "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    And Alice picked the fill color "#aa0000" in the popover
    When Alice reloads the page
    And Alice clicks "Altar"
    Then Alice's recent colors are "#aa0000"

  @UI-22c @mapping @ui
  Scenario: Another chamber keeps its own recent colors
    Given Alice picked the fill color "#aa0000" in another chamber
    And a hex shape "Altar" at (100, 100) sized 20 by 20
    When Alice clicks "Altar"
    Then Alice has no recent colors

  @UI-23 @UI-23b @mapping @ui
  Scenario: The paintbrush copies a room's style to another room
    Given a hex room "Vault" at (100, 100) sized 60 by 60 with color "#aa0000"
    And a rect room "Cell" at (300, 100) sized 60 by 60
    And Alice picked up the style of "Vault" with the paintbrush tool
    When Alice clicks "Cell" with the paintbrush tool
    Then Alice sent exactly 1 op during the gesture
    And "Cell" has shape "hex" in Alice's model
    And "Cell" has color "#aa0000" in Alice's model

  @UI-23 @mapping @ui
  Scenario: Each later click paints one more object
    Given a hex room "Vault" at (100, 100) sized 60 by 60 with color "#aa0000"
    And a rect room "Cell" at (300, 100) sized 60 by 60
    And a rect room "Den" at (500, 100) sized 60 by 60
    And Alice picked up the style of "Vault" with the paintbrush tool
    When Alice clicks "Cell" and "Den" with the paintbrush tool
    Then Alice sent exactly 2 ops during the gesture

  @UI-23b @mapping @ui
  Scenario: Only the shared style fields apply
    Given a hex room "Vault" at (100, 100) sized 60 by 60 with color "#aa0000"
    And a note "Scrap" at (300, 100) sized 80 by 40
    And Alice picked up the style of "Vault" with the paintbrush tool
    When Alice clicks "Scrap" with the paintbrush tool
    Then "Scrap" has color "#aa0000" in Alice's model

  @UI-23b @mapping @ui
  Scenario: An object sharing no style is left alone
    Given a hex room "Vault" at (100, 100) sized 60 by 60 with color "#aa0000"
    And a corridor "Tunnel" with a free last point at (300, 300)
    And Alice picked up the style of "Vault" with the paintbrush tool
    When Alice clicks "Tunnel" with the paintbrush tool
    Then Alice sent no op during the gesture

  @UI-23c @mapping @ui
  Scenario: Esc drops the picked-up style
    Given a hex room "Vault" at (100, 100) sized 60 by 60 with color "#aa0000"
    And a rect room "Cell" at (300, 100) sized 60 by 60
    And Alice picked up the style of "Vault" with the paintbrush tool
    And Alice pressed Esc
    When Alice clicks "Cell" with the paintbrush tool
    Then Alice sent no op during the gesture

  @UI-23c @mapping @ui
  Scenario: Another tool drops the picked-up style
    Given a hex room "Vault" at (100, 100) sized 60 by 60 with color "#aa0000"
    And a rect room "Cell" at (300, 100) sized 60 by 60
    And Alice picked up the style of "Vault" with the paintbrush tool
    And Alice switched to the select tool and back to the paintbrush tool
    When Alice clicks "Cell" with the paintbrush tool
    Then Alice sent no op during the gesture

  @UI-24 @mapping @ui
  Scenario: The room tool stays active after placing a room
    When Alice drags a box with the room tool from (100, 100) to (200, 160)
    Then the room tool is active

  @UI-24b @mapping @ui
  Scenario: A placed room becomes the selection
    Given a note "A" at (10, 10) sized 40 by 40
    And Alice selected "A"
    When Alice drags a box with the room tool from (100, 100) to (200, 160)
    Then the selection is the new room

  @UI-24b @mapping @ui
  Scenario: A drawn corridor becomes the selection
    When Alice clicks points (10, 10) and (50, 60) with the corridor tool
    And Alice finishes the corridor with the Esc key
    Then the selection is the new corridor

  @UI-24c @mapping @ui
  Scenario Outline: A plain click with the room or shape tool selects an object
    Given a note "A" at (10, 10) sized 40 by 40
    When Alice clicks "A" with the <tool> tool
    Then the selection is "A"
    And Alice sent no op during the gesture

    Examples:
      | tool  |
      | room  |
      | shape |

  @UI-24d @mapping @ui
  Scenario: A click on a note with the note tool selects it
    Given a note "A" at (10, 10) sized 40 by 40
    When Alice clicks "A" with the note tool
    Then the selection is "A"
    And Alice sent no op during the gesture

  @UI-24e @mapping @ui
  Scenario: A click on a corridor with the corridor tool selects it
    Given a corridor "Tunnel" with a free last point at (300, 300)
    When Alice clicks "Tunnel" with the corridor tool
    Then the selection is "Tunnel"

  @UI-24f @mapping @ui
  Scenario: Shift-click with a placing tool extends the selection
    Given a note "A" at (10, 10) sized 40 by 40
    And a note "B" at (100, 10) sized 40 by 40
    And Alice selected "A"
    When Alice shift-clicks "B" with the room tool
    Then the selection is "A, B"

  @UI-25 @mapping @ui
  Scenario: Drawing a room shows its size
    When Alice holds a box with the room tool from (100, 100) to (140, 130) without releasing
    Then Alice's size readout shows "40 × 30"

  @UI-25b @mapping @ui
  Scenario: Resizing a shape shows its size
    Given a hex shape "Altar" at (100, 100) sized 20 by 20
    And Alice selected "Altar"
    When Alice holds the bottom-right handle of "Altar" at (160, 150) without releasing
    Then Alice's size readout shows "60 × 50"

  @UI-25c @mapping @ui
  Scenario: The readout shows the snapped size
    When Alice holds a box with the shape tool from (100, 100) to (143, 127) without releasing
    Then Alice's size readout shows "40 × 30"

  @UI-25c @mapping @ui
  Scenario: An unsnapped size is rounded to whole units
    Given Alice turned snapping off
    When Alice holds a box with the room tool from (100, 100) to (143.6, 127.2) without releasing
    Then Alice's size readout shows "44 × 27"

  @UI-25d @mapping @ui
  Scenario: The readout clears on release
    When Alice holds a box with the room tool from (100, 100) to (140, 130) without releasing
    And Alice releases the mouse
    Then Alice shows no size readout
