@scale
Feature: Measurement scales
  A scale makes the ruler and sizes read as in-game distances: so many feet to a square, so many miles to a hex step.

  Rule: Server handling of scales

    Background:
      Given a chamber with Alice and Bob connected

    @SCALE-2 @SYNC-2 @http
    Scenario: A new chamber has no scales
      When Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has the chamber's scales unset

    @SCALE-1 @SCALE-3 @OPS-7 @http
    Scenario: A member sets the chamber's square scale
      When Bob sets the chamber's square scale to "5 ft"
      Then the op is applied
      And Alice receives a meta op setting the square scale to "5 ft"

    @SCALE-3 @http
    Scenario: A null clears a chamber scale
      Given the chamber's square scale is "5 ft"
      When Alice clears the chamber's square scale
      Then the op is applied
      And Bob receives a meta op clearing the square scale

    @SCALE-3 @PER-3 @http
    Scenario: A restarted server keeps the chamber's scales
      Given the chamber's square scale is "5 ft"
      And the chamber's hex scale is "6 mi"
      When the server restarts
      And Alice reconnects
      Then Alice's snapshot has the chamber's square scale "5 ft"
      And Alice's snapshot has the chamber's hex scale "6 mi"

    @SCALE-4 @OBJ-18 @http
    Scenario: A frame carries its own scale
      When Alice adds a frame "Crypt" at (100, 100) sized 200 by 150 with square scale "1.5 m"
      Then the op is applied
      And Bob receives "Crypt" setting the square scale "1.5 m" and no hex scale

    @SCALE-6 @http
    Scenario: A scale's unit is stored trimmed
      When Alice sends the chamber's square scale as amount 5 and unit "  ft  "
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has the chamber's square scale "5 ft"

    @SCALE-7 @http
    Scenario: A unit of 16 characters is kept
      When Alice sets the chamber's square scale to "5 leagues by night"
      Then the op is applied
      And Bob receives a meta op setting the square scale to "5 leagues by night"

    @SCALE-7 @http
    Scenario Outline: A meta patch with an invalid scale is rejected
      Given the chamber's square scale is "5 ft"
      When Alice sends the chamber's square scale as amount <amount> and unit <unit>
      Then the op is rejected with status 400 and code "invalid_payload"

      Examples:
        | amount | unit                                     |
        | 0      | "ft"                                     |
        | -5     | "ft"                                     |
        | 5      | ""                                       |
        | 5      | "   "                                    |
        | 5      | "leagues by nights"                      |
        | 5      | the characters U+0066, U+0007 and U+0074 |

    @SCALE-7 @http
    Scenario Outline: A frame with an invalid scale is rejected
      Given a frame "Crypt" at (100, 100) sized 200 by 150 with square scale "1.5 m"
      When Alice sends "Crypt"'s square scale as amount <amount> and unit <unit>
      Then the op is rejected with status 400 and code "invalid_payload"

      Examples:
        | amount | unit                                     |
        | 0      | "ft"                                     |
        | -5     | "ft"                                     |
        | 5      | ""                                       |
        | 5      | "   "                                    |
        | 5      | "leagues by nights"                      |
        | 5      | the characters U+0066, U+0007 and U+0074 |

  Rule: The chamber's scale button and panel

    Background:
      Given a board open for Alice in a new chamber

    @SCALE-25 @UI-51 @ui
    Scenario: The scale button reads scale when nothing is set
      Then Alice's scale button reads "scale"

    @SCALE-25 @ui
    Scenario: The scale button shows the chamber's scales
      Given the chamber's square scale is "5 ft"
      And the chamber's hex scale is "6 mi"
      Then Alice's scale button reads "□ 5 ft ⬡ 6 mi"

    @SCALE-26 @ui
    Scenario: Another member's scale change reaches the scale button
      Given a board open for Bob in the same chamber
      When Alice sets the chamber's square scale to "5 ft"
      Then Bob's scale button reads "□ 5 ft"

    @SCALE-27 @ui
    Scenario: The Chamber scale panel holds the chamber's scales
      Given the chamber's square scale is "5 ft"
      When Alice opens the Chamber scale panel
      Then Alice's Chamber scale panel shows square "5 ft" and hex ""

    @SCALE-28 @ui
    Scenario: A typed chamber scale is sent as one meta op
      When Alice types "5 ft" into the Chamber scale panel's square field
      Then Alice's last op sets the chamber's square scale to "5 ft"
      And Alice sent exactly 1 op during the gesture

    @SCALE-28 @ui
    Scenario: A cleared chamber scale is sent as null
      Given the chamber's square scale is "5 ft"
      When Alice clears the Chamber scale panel's square field
      Then Alice's last op clears the chamber's square scale

    @SCALE-28 @ui
    Scenario: A retyped unchanged chamber scale sends nothing
      Given the chamber's square scale is "5 ft"
      When Alice types "5ft" into the Chamber scale panel's square field
      Then Alice sent no op during the gesture

    @SCALE-41 @ui
    Scenario: A scale's own amount is shown in full
      Given the chamber's square scale is "0.125 ft"
      And the chamber's hex scale is "0.0000001 mi"
      Then Alice's scale button reads "□ 0.125 ft ⬡ 0.0000001 mi"

    @SCALE-28 @SCALE-41 @ui
    Scenario: An untouched scale field sends nothing
      Given the chamber's square scale is "0.125 ft"
      When Alice commits the Chamber scale panel's square field untouched
      Then Alice sent no op during the gesture
      And Alice's Chamber scale panel shows square "0.125 ft" and hex ""

    @SCALE-29 @ui
    Scenario Outline: A scale field reads a number and a unit
      When Alice types <typed> into the Chamber scale panel's square field
      Then Alice's last op sets the chamber's square scale to "<scale>"

      Examples:
        | typed     | scale |
        | "1.5m"    | 1.5 m |
        | " 1,5 m " | 1.5 m |
        | "6  mi"   | 6 mi  |

    @SCALE-30 @ui
    Scenario Outline: An unreadable chamber scale is refused with a notice
      Given the chamber's square scale is "5 ft"
      When Alice types "<typed>" into the Chamber scale panel's square field
      Then Alice sent no op during the gesture
      And Alice's Chamber scale panel shows square "5 ft" and hex ""
      And Alice sees a notice saying "A scale is a number and a unit, such as 5 ft."

      Examples:
        | typed               |
        | 5                   |
        | 0 ft                |
        | ft                  |
        | 5 leagues by nights |

    @SCALE-31 @ui
    Scenario: Esc closes the Chamber scale panel from its field without sending
      Given the chamber's square scale is "5 ft"
      And Alice typed "10 ft" into the Chamber scale panel's square field without committing
      When Alice presses Esc
      Then Alice's Chamber scale panel is closed
      And Alice sent no op during the gesture
      When Alice opens the Chamber scale panel
      Then Alice's Chamber scale panel shows square "5 ft" and hex ""

    @SCALE-31 @ui
    Scenario: Esc closes the Chamber scale panel outside its fields
      Given Alice opened the Chamber scale panel
      And Alice moved the keyboard focus to the scale button
      When Alice presses Esc
      Then Alice's Chamber scale panel is closed

    @SCALE-32 @UI-97 @ui
    Scenario: Esc that closes the Chamber scale panel keeps the selection
      Given a note "A" at (100, 100) sized 40 by 40
      And Alice selected "A"
      And Alice opened the Chamber scale panel
      When Alice presses Esc
      Then Alice's Chamber scale panel is closed
      And the selection is "A"

    @SCALE-32 @UI-98g @ui
    Scenario: Esc that closes the Chamber scale panel keeps the ruler measurement
      Given Alice selected the ruler tool
      And Alice clicked (100, 100) with the ruler tool
      And Alice opened the Chamber scale panel
      When Alice presses Esc
      Then Alice's Chamber scale panel is closed
      And Alice has an active ruler measurement

    @SCALE-33 @ui
    Scenario: A press outside the Chamber scale panel commits its typed scale
      Given Alice typed "5 ft" into the Chamber scale panel's square field without committing
      When Alice clicks (100, 100) with the select tool
      Then Alice's Chamber scale panel is closed
      And Alice's last op sets the chamber's square scale to "5 ft"

    @SCALE-3 @UNDO-12 @ui
    Scenario: A chamber scale change is not undoable
      When Alice sets the chamber's square scale to "5 ft"
      Then Alice's last op sets the chamber's square scale to "5 ft"
      And Alice's undo depth is 0

    @SCALE-28 @SYNC-15 @ui
    Scenario: A chamber scale committed while disconnected sends nothing
      Given Alice's connection was lost
      When Alice types "5 ft" into the Chamber scale panel's square field
      Then Alice sent no op during the gesture
      And Alice sees a notice saying "Edits are paused until the connection returns."

    @UI-80b @SCALE-25 @ui
    Scenario: Two long scales keep the member controls on the first row
      Given Alice's window is 640 pixels wide
      And another member renamed the chamber to a 120-character name
      And the chamber's square scale is "5 leagues by night"
      And the chamber's hex scale is "6 furlongs at dusk"
      Then Alice's scale button reads "□ 5 leagues by night ⬡ 6 furlongs at dusk"
      And Alice's rename button, roster count and skull button stay on the top bar's first row with the chamber name field

    @UI-63 @SCALE-25 @ui
    Scenario: Every bar control is reachable in a 640-pixel window with two long scales
      Given Alice's window is 640 pixels wide
      And the chamber's square scale is "5 leagues by night"
      And the chamber's hex scale is "6 furlongs at dusk"
      Then Alice's scale button reads "□ 5 leagues by night ⬡ 6 furlongs at dusk"
      And every control of Alice's top bar and tool bar is fully visible

  Rule: A frame's own scale

    Background:
      Given a board open for Alice in a new chamber

    @SCALE-34 @SCALE-36 @ui
    Scenario: A frame that follows the chamber shows its scales as placeholders
      Given the chamber's square scale is "5 ft"
      And the chamber's hex scale is "6 mi"
      And a frame "Keep" at (20, 20) sized 200 by 150
      When Alice selects "Keep"
      Then Alice's frame scale fields are blank with the placeholders "5 ft" and "6 mi"
      And Alice's popover reads "blank follows the chamber"

    @SCALE-34 @ui
    Scenario: A frame's scale placeholder reads none without a chamber scale
      Given a frame "Keep" at (20, 20) sized 200 by 150
      When Alice selects "Keep"
      Then Alice's frame scale fields are blank with the placeholders "none" and "none"

    @SCALE-35 @FRAME-14b @ui
    Scenario: Typing a frame's scale sends one update
      Given a frame "Keep" at (20, 20) sized 200 by 150
      And Alice selected "Keep"
      When Alice types "1.5 m" into the frame's square scale field
      Then "Keep" sets the square scale "1.5 m" and no hex scale in Alice's model
      And Alice sent exactly 1 op during the gesture

    @SCALE-35 @ui
    Scenario: Clearing a frame's scale field drops that scale
      Given a frame "Keep" at (20, 20) sized 200 by 150 with square scale "1.5 m" and hex scale "6 mi"
      And Alice selected "Keep"
      When Alice clears the frame's square scale field
      Then "Keep" sets no square scale and the hex scale "6 mi" in Alice's model

    @SCALE-36 @ui
    Scenario: A frame with its own scale offers follow chamber
      Given a frame "Keep" at (20, 20) sized 200 by 150 with square scale "1.5 m"
      When Alice selects "Keep"
      Then Alice's popover reads "its own scale"
      And Alice's popover offers the follow chamber button

    @SCALE-37 @ui
    Scenario: Follow chamber drops both of a frame's scales
      Given a frame "Keep" at (20, 20) sized 200 by 150 with square scale "1.5 m" and hex scale "6 mi"
      And Alice selected "Keep"
      When Alice clicks follow chamber in the popover
      Then "Keep" sets no square scale and no hex scale in Alice's model
      And Alice sent exactly 1 op during the gesture

    @SCALE-30 @ui
    Scenario: An unreadable frame scale is refused with a notice
      Given a frame "Keep" at (20, 20) sized 200 by 150 with square scale "1.5 m"
      And Alice selected "Keep"
      When Alice types "1.5" into the frame's square scale field
      Then Alice sent no op during the gesture
      And Alice's frame scale fields show "1.5 m" and ""
      And Alice sees a notice saying "A scale is a number and a unit, such as 5 ft."

    @UI-100b @SCALE-35 @ui
    Scenario: An unsent frame scale reaches its frame when a tool is chosen
      Given a frame "Keep" at (20, 20) sized 200 by 150
      And Alice selected "Keep"
      And Alice typed "1.5 m" into the frame's square scale field without committing
      When Alice selects the room tool
      Then "Keep" sets the square scale "1.5 m" and no hex scale in Alice's model
      And Alice sent exactly 1 op during the gesture

    @SCALE-38 @UI-13e @ui
    Scenario: A frame with its own scale shows a legend
      Given a frame "Crypt" at (20, 20) sized 400 by 200 with square scale "1.5 m" and hex scale "6 mi"
      Then Alice's board shows the legend "□ 1.5 m ⬡ 6 mi" on "Crypt"

    @SCALE-38 @ui
    Scenario: A frame that follows the chamber shows no legend
      Given the chamber's square scale is "5 ft"
      And a frame "Crypt" at (20, 20) sized 200 by 150 with square scale "1.5 m"
      And a frame "Keep" at (240, 20) sized 200 by 150
      Then Alice's board shows the legend "□ 1.5 m" on "Crypt"
      And Alice's board shows no legend on "Keep"

    @SCALE-4 @SCALE-38 @ui
    Scenario: A frame setting the chamber's own scale still shows a legend
      Given the chamber's square scale is "5 ft"
      And a frame "Keep" at (20, 20) sized 200 by 150 with square scale "5 ft"
      Then Alice's board shows the legend "□ 5 ft" on "Keep"

    @SCALE-39 @ui
    Scenario: A frame's legend hides below half zoom
      Given a frame "Crypt" at (20, 20) sized 600 by 400 with square scale "1.5 m"
      When Alice clicks the "zoom -" button 3 times
      Then Alice's board shows the legend "□ 1.5 m" on "Crypt"
      When Alice clicks the "zoom -" button
      Then Alice's board shows no legend on "Crypt"

    @SCALE-40 @ui
    Scenario: A small frame shows no legend
      Given a frame "Crypt" at (20, 20) sized 200 by 150 with square scale "1.5 m"
      And a frame "Well" at (240, 20) sized 10 by 10 with square scale "10 ft"
      Then Alice's board shows the legend "□ 1.5 m" on "Crypt"
      And Alice's board shows no legend on "Well"

  Rule: The ruler reads a scale

    Background:
      Given a board open for Alice in a new chamber
      And Alice turned snapping off

    @SCALE-12 @SCALE-14 @UI-13e @ui
    Scenario: The ruler reads squares when no scale is set
      Given Alice selected the ruler tool
      When Alice clicks (100, 100) with the ruler tool
      And Alice moves the pointer to (130, 140)
      Then Alice's ruler distance reads "5 sq"
      And Alice's ruler names no step

    @SCALE-8 @SCALE-12 @SCALE-14 @ui
    Scenario: The ruler reads the chamber's square scale and names its step
      Given the chamber's square scale is "5 ft"
      And Alice selected the ruler tool
      When Alice clicks (100, 100) with the ruler tool
      And Alice moves the pointer to (130, 140)
      Then Alice's ruler distance reads "25 ft"
      And Alice's ruler names the step "□ = 5 ft"

    @SCALE-5 @SCALE-13 @ui
    Scenario: A ruler started in a frame reads the frame's scale
      Given the chamber's square scale is "5 ft"
      And a frame "Crypt" at (20, 20) sized 120 by 80 with square scale "1.5 m"
      And Alice selected the ruler tool
      When Alice clicks (50, 50) with the ruler tool
      And Alice moves the pointer to (290, 150)
      Then Alice's ruler distance reads "39 m"
      And Alice's ruler names the step "□ = 1.5 m"

    @SCALE-5 @SCALE-13 @ui
    Scenario: A ruler started in a frame that follows the chamber reads the chamber's scale
      Given the chamber's square scale is "5 ft"
      And a frame "Keep" at (20, 20) sized 120 by 80
      And Alice selected the ruler tool
      When Alice clicks (50, 50) with the ruler tool
      And Alice moves the pointer to (80, 90)
      Then Alice's ruler distance reads "25 ft"

    @SCALE-13 @ui
    Scenario: The smaller of two frames sets a ruler's scale
      Given a frame "Keep" at (10, 10) sized 280 by 150 with square scale "10 ft"
      And a frame "Crypt" at (40, 40) sized 80 by 60 with square scale "1.5 m"
      And Alice selected the ruler tool
      When Alice clicks (60, 60) with the ruler tool
      And Alice moves the pointer to (90, 100)
      Then Alice's ruler distance reads "7.5 m"

    @SCALE-9 @SCALE-11 @SCALE-14 @ui
    Scenario: A ruler started on a hex reads the hex scale
      Given the chamber's square scale is "5 ft"
      And the chamber's hex scale is "6 mi"
      And a flat hex "Tile" at (60, 60) with size 40
      And Alice selected the ruler tool
      When Alice clicks (80, 77.3205) with the ruler tool
      And Alice moves the pointer to (110, 117.3205)
      Then Alice's ruler distance reads "8.67 mi"
      And Alice's ruler names the step "⬡ = 6 mi"

    @SCALE-9 @SCALE-11 @ui
    Scenario: A ruler on a hex steps by that hex's size
      Given the chamber's hex scale is "6 mi"
      And a flat hex "Tile" at (60, 60) with size 60
      And Alice selected the ruler tool
      When Alice clicks (90, 85.9808) with the ruler tool
      And Alice moves the pointer to (120, 125.9808)
      Then Alice's ruler distance reads "5.78 mi"

    @SCALE-9 @SCALE-11 @SCALE-14 @ui
    Scenario: Without a hex scale a ruler on a hex counts hex steps
      Given the chamber's square scale is "5 ft"
      And a flat hex "Tile" at (60, 60) with size 40
      And Alice selected the ruler tool
      When Alice clicks (80, 77.3205) with the ruler tool
      And Alice moves the pointer to (110, 117.3205)
      Then Alice's ruler distance reads "1.45 hex"
      And Alice's ruler names no step

    @SCALE-12 @ui
    Scenario: A ruler started off a hex ignores the hex scale
      Given the chamber's hex scale is "6 mi"
      And a flat hex "Tile" at (60, 60) with size 40
      And Alice selected the ruler tool
      When Alice clicks (20, 20) with the ruler tool
      And Alice moves the pointer to (80, 80)
      Then Alice's ruler distance reads "8.49 sq"
      And Alice's ruler names no step

    @SCALE-15 @ui
    Scenario: A measurement under way keeps its scale through a scale change
      Given Alice selected the ruler tool
      And Alice clicked (100, 100) with the ruler tool
      And Alice moved the pointer to (130, 140)
      When another member sets the chamber's square scale to "5 ft"
      Then Alice's ruler distance still reads "5 sq"
      And Alice's ruler names no step

    @SCALE-15 @ui
    Scenario: A measurement under way keeps its hex's step through a resize
      Given the chamber's hex scale is "6 mi"
      And a flat hex "Tile" at (60, 60) with size 40
      And Alice selected the ruler tool
      And Alice clicked (80, 77.3205) with the ruler tool
      And Alice moved the pointer to (110, 117.3205)
      When another member resizes "Tile" to 60 by 51.9615
      Then Alice's ruler distance still reads "8.67 mi"

  Rule: A snapped anchor picks the ruler's scale

    Background:
      Given a board open for Alice in a new chamber

    @SCALE-11 @UI-98d @ui
    Scenario: A click snapped onto a hex reads hex steps
      Given the chamber's hex scale is "6 mi"
      And a flat hex "Tile" at (60, 60) with size 40
      And Alice selected the ruler tool
      When Alice clicks (80, 57) with the ruler tool
      And Alice moves the pointer to (113, 117)
      Then Alice's ruler measurement runs from (80, 77.3205) to (115, 115) and reads "8.91 mi"

    @SCALE-13 @UI-98d @ui
    Scenario: A click snapped into a frame reads the frame's scale
      Given a frame "Crypt" at (22, 20) sized 120 by 80 with square scale "1.5 m"
      And Alice selected the ruler tool
      When Alice clicks (21, 50) with the ruler tool
      And Alice moves the pointer to (63, 97)
      Then Alice's ruler measurement runs from (25, 55) to (65, 95) and reads "8.49 m"

  Rule: Sizes read in a scale

    Background:
      Given a board open for Alice in a new chamber

    @SCALE-10 @UI-25c @ui
    Scenario Outline: Shown sizes keep about three figures
      Given the chamber's square scale is "<scale>"
      And Alice turned snapping off
      When Alice holds a box with the room tool from (100, 100) to <end> without releasing
      Then Alice's size readout shows "<readout>"

      Examples:
        | scale | end                  | readout        |
        | 5 ft  | (108, 104)           | 4 × 2 ft       |
        | 5 ft  | (112.6875, 117.3125) | 6.34 × 8.66 ft |
        | 5 ft  | (147.375, 121.25)    | 23.7 × 10.6 ft |
        | 50 ft | (121.375, 131.25)    | 107 × 156 ft   |

    @SCALE-16 @UI-25c @ui
    Scenario: A size readout reads the chamber's square scale
      Given the chamber's square scale is "5 ft"
      And a rect room "Hall" at (100, 100) sized 40 by 30
      And Alice selected "Hall"
      When Alice holds the bottom-right handle of "Hall" at (160, 140) without releasing
      Then Alice's size readout shows "30 × 20 ft"

    @SCALE-16 @ui
    Scenario: An object in a frame reads its size in the frame's scale
      Given the chamber's square scale is "5 ft"
      And a frame "Crypt" at (20, 20) sized 200 by 150 with square scale "1.5 m"
      And a rect room "Vault" at (20, 20) sized 40 by 30 inside "Crypt"
      And Alice selected "Vault"
      When Alice holds the bottom-right handle of "Vault" at (100, 90) without releasing
      Then Alice's size readout shows "9 × 7.5 m"

    @SCALE-16 @ui
    Scenario: An object in a hex reads its size in the square scale
      Given the chamber's square scale is "5 ft"
      And the chamber's hex scale is "6 mi"
      And a flat hex "Tile" at (40, 40) with size 80
      And a POI "Camp" at (20, 20) sized 10 by 10 inside "Tile"
      And Alice selected "Camp"
      When Alice holds the bottom-right handle of "Camp" at (80, 80) without releasing
      Then Alice's size readout shows "10 × 10 ft"

    @SCALE-17 @ui
    Scenario: A room drawn in a frame reads the frame's scale
      Given the chamber's square scale is "5 ft"
      And a frame "Crypt" at (20, 20) sized 200 by 150 with square scale "1.5 m"
      When Alice holds a box with the room tool from (40, 40) to (80, 70) without releasing
      Then Alice's size readout shows "6 × 4.5 m"

    @SCALE-18 @ui
    Scenario: A frame's own size reads in its own scale
      Given the chamber's square scale is "5 ft"
      And a frame "Crypt" at (20, 20) sized 120 by 80 with square scale "1.5 m"
      And Alice selected "Crypt"
      When Alice holds the bottom-right handle of "Crypt" at (160, 120) without releasing
      Then Alice's size readout shows "21 × 15 m"

    @SCALE-18 @ui
    Scenario: A drawn frame reads in the chamber's scale
      Given the chamber's square scale is "5 ft"
      And a frame "Crypt" at (20, 20) sized 200 by 150 with square scale "1.5 m"
      When Alice holds a box with the frame tool from (40, 40) to (80, 70) without releasing
      Then Alice's size readout shows "20 × 15 ft"

    @SCALE-19 @UI-25b @ui
    Scenario: A hex's size reads in plain squares under a square scale
      Given the chamber's square scale is "5 ft"
      And a flat hex "Tile" at (100, 100) with size 40
      And Alice selected "Tile"
      When Alice holds the top-left handle of "Tile" at (91, 95) without releasing
      Then Alice's size readout shows "4.9 × 4.24 sq"

    @SCALE-20 @SCALE-21 @UI-33g @ui
    Scenario: The room tool's size reads in the chamber's scale
      Given the chamber's square scale is "5 ft"
      When Alice selects the room tool
      Then the popover shows w "20"
      And the popover shows h "15"
      And Alice's popover names the unit "ft"

    @SCALE-16 @SCALE-21 @UI-2b @ui
    Scenario: A selected room's size reads in its frame's scale
      Given the chamber's square scale is "5 ft"
      And a frame "Crypt" at (20, 20) sized 200 by 150 with square scale "1.5 m"
      And a rect room "Vault" at (20, 20) sized 50 by 40 inside "Crypt"
      When Alice selects "Vault"
      Then the popover shows w "7.5"
      And the popover shows h "6"
      And Alice's popover names the unit "m"

    @SCALE-22 @ui
    Scenario: Typing back a shown size leaves the room unchanged
      Given the chamber's square scale is "5 ft"
      And a rect room "Hall" at (100, 100) sized 43.74 by 30
      And Alice selected "Hall"
      When Alice types width 21.9 in the popover
      Then "Hall" has size 43.74 by 30 in Alice's model
      And Alice sent no op during the gesture

    @SCALE-23 @ui
    Scenario: A typed size is stored to a hundredth of a world unit
      Given the chamber's square scale is "3 ft"
      And a rect room "Hall" at (100, 100) sized 40 by 30
      And Alice selected "Hall"
      When Alice types width 10 in the popover
      Then "Hall" has size 33.33 by 30 in Alice's model

    @HEX-12 @SCALE-19 @ui
    Scenario: A selected hex's size reads in plain squares
      Given the chamber's square scale is "5 ft"
      And a flat hex "Tile" at (100, 100) with size 40
      When Alice selects "Tile"
      Then the popover shows size "4"
      And Alice's popover names the unit "sq"

    @HEX-12 @SCALE-22 @ui
    Scenario: Typing back a shown hex size leaves the hex unchanged
      Given a flat hex "Tile" at (100, 100) with size 46.667
      And Alice selected "Tile"
      When Alice types size 4.67 in the popover
      Then Alice's model contains a flat hex at (100, 100) with size 46.667
      And Alice sent no op during the gesture

    @SCALE-20 @HEX-2 @ui
    Scenario: The hex tool's size reads plain squares under a square scale
      Given the chamber's square scale is "5 ft"
      When Alice selects the hex tool
      Then Alice's hex options show "flat-top" at size "4" with fill "#d9d2c3"
      And Alice's popover names the unit "sq"

    @SCALE-24 @ui
    Scenario: The hex tool names the chamber's hex scale
      Given the chamber's hex scale is "6 mi"
      When Alice selects the hex tool
      Then Alice's hex options name the step "⬡ = 6 mi"

    @SCALE-24 @ui
    Scenario: The hex tool shows no step line without a hex scale
      Given the chamber's square scale is "5 ft"
      When Alice selects the hex tool
      Then Alice's hex options show "flat-top" at size "4" with fill "#d9d2c3"
      And Alice's hex options name no step
