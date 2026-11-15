@obj
Feature: Object model
  The fields, kinds, and stacking rules shared by everything placed on the board.

  Background:
    Given a chamber with Alice and Bob connected

  @OBJ-1 @http
  Scenario: An added object is broadcast with every field
    When Alice adds a note "Scrap" at (10, 20) sized 30 by 40
    Then Bob receives "Scrap" with fields "id, kind, parent, x, y, w, h, rot, z, props"

  @OBJ-1b @ui
  Scenario: The anchor is the top-left corner
    Given a board open for Alice containing a note "Scrap" at (40, 60) sized 20 by 10
    Then Alice's render list has the center of "Scrap" at (50, 65)

  @OBJ-2 @http
  Scenario: Fractional coordinates survive a round trip
    When Alice adds a note "Scrap" at (10.125, 20.625) sized 30 by 40
    Then Bob receives "Scrap" at (10.125, 20.625)

  @OBJ-2b @ROOM-5 @http
  Scenario: A child keeps relative coordinates when its room moves
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And a note "Scrap" at (5, 6) inside "Hall"
    When Alice moves "Hall" to (300, 400)
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has "Scrap" at (5, 6) inside "Hall"

  @OBJ-3 @http
  Scenario: A new chamber has a grid period of 10
    When Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has grid period 10

  @OBJ-3 @http
  Scenario: The grid period changes through a meta op
    When Alice sets the grid period to 25
    Then Bob receives a meta op with grid period 25

  @OBJ-3b @http
  Scenario: Changing the grid period leaves objects in place
    Given a note "Scrap" at (13, 27)
    When Alice sets the grid period to 25
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has "Scrap" at (13, 27)

  @OBJ-1c @http
  Scenario: Optional object fields take defaults
    When Alice adds a note "Scrap" at (0, 0) without parent or rot
    Then Bob receives "Scrap" with parent "" at rot 0

  @OBJ-4 @SYNC-3b @http
  Scenario: The first object gets z of 1
    When Alice adds a note "Scrap" at (0, 0) without a z
    Then Bob receives "Scrap" with z 1

  @OBJ-4 @http
  Scenario: A new object lands above the highest z
    Given a note "Low" at (0, 0) with z 7
    When Alice adds a note "Top" at (0, 0) without a z
    Then Bob receives "Top" with z 8

  @OBJ-4b @http
  Scenario: A supplied z is kept
    Given a note "Low" at (0, 0) with z 7
    When Alice adds a note "Sunk" at (0, 0) with z -3
    Then Bob receives "Sunk" with z -3

  @OBJ-4c @ui
  Scenario: Equal z ties draw in ascending id order
    Given a board open for Alice containing notes with equal z and ids "bbb, aaa, ccc"
    Then Alice's draw order is "aaa, bbb, ccc"

  @OBJ-4d @ui
  Scenario: Bring to front places the object on top
    Given a board open for Alice containing notes "A" with z 1, "B" with z 2, and "C" with z 5
    When Alice brings "A" to the front
    Then "A" has z 6 in Alice's model

  @OBJ-4d @ui
  Scenario: Send to back places the object at the bottom
    Given a board open for Alice containing notes "A" with z 1, "B" with z 2, and "C" with z 5
    When Alice sends "C" to the back
    Then "C" has z 0 in Alice's model

  @OBJ-4d @SYNC-12 @ui
  Scenario: Bringing several objects to the front sends one op
    Given a board open for Alice containing notes "A" with z 1, "B" with z 2, and "C" with z 5
    And Alice selected "A, B"
    When Alice clicks front in the popover
    Then Alice sent exactly 1 op during the gesture

  @OBJ-5 @http
  Scenario Outline: Non-structural kinds may rotate
    When Alice adds a <kind> "Thing" with rot 45
    Then Bob receives "Thing" with rot 45

    Examples:
      | kind  |
      | note  |
      | image |

  @OBJ-5 @ui
  Scenario: Rotation pivots clockwise on the center
    Given a board open for Alice containing a note "Scrap" at (40, 60) sized 20 by 10 with rot 90
    Then Alice's render list has the first corner of "Scrap" at (55, 55)

  @OBJ-5b @OPS-10j @mapping @http
  Scenario Outline: Structural kinds cannot rotate
    When Alice adds a <kind> "Thing" with rot 45
    Then the op is rejected with status 422 and code "rotation_not_allowed"

    Examples:
      | kind    |
      | room    |
      | line    |
      | poi     |

  @OBJ-6 @mapping @http
  Scenario Outline: Each kind can be added
    When Alice adds a valid <kind> "Thing"
    Then Bob receives "Thing" of kind "<kind>"

    Examples:
      | kind    |
      | room    |
      | line    |
      | image   |
      | note    |
      | poi     |

  @OBJ-7 @mapping @http
  Scenario Outline: Rooms accept every preset shape
    When Alice adds a <shape> room "Hall" at (0, 0) sized 40 by 20
    Then Bob receives "Hall" with props "shape, label, color"
    And "Hall" has shape "<shape>"

    Examples:
      | shape    |
      | rect     |
      | ellipse  |

  @OBJ-7 @OBJ-16 @mapping @http
  Scenario: A polygon room carries its points
    When Alice adds a poly room "Hall" at (0, 0) sized 40 by 20 with points (0, 0) (1, 0) (0.5, 1)
    Then Bob receives "Hall" with props "shape, label, color, points"
    And "Hall" has points (0, 0) (1, 0) (0.5, 1)


  @OBJ-9 @http
  Scenario: A note carries its props
    When Alice adds a note "Scrap" at (0, 0) sized 30 by 40
    Then Bob receives "Scrap" with props "text, color, size"

  @OBJ-9b @http
  Scenario: A note can be resized
    Given a note "Scrap" at (0, 0) sized 30 by 40
    When Alice resizes "Scrap" to 80 by 90
    Then Bob receives an update of "Scrap" to 80 by 90

  @OBJ-9c @ui
  Scenario: Long note text wraps inside the box
    Given a board open for Alice containing a note "Scrap" sized 100 by 200 with text "the quick brown fox jumps over the lazy dog again and again"
    Then "Scrap" renders more than one line
    And every line width of "Scrap" is within its text width

  @OBJ-9d @ui
  Scenario: Overflowing note text is clipped
    Given a board open for Alice containing a note "Scrap" sized 60 by 20 with text "line after line after line after line after line after line"
    Then "Scrap" renders as clipped

  @OBJ-9d @ui
  Scenario: Fitting note text is not clipped
    Given a board open for Alice containing a note "Scrap" sized 200 by 200 with text "short"
    Then "Scrap" renders as not clipped

  @OBJ-10 @http
  Scenario: An image references its uploaded file
    Given Alice uploaded a 300 by 200 PNG
    When Alice adds an image "Map" referencing that upload
    Then Bob receives "Map" with props "file, natural_w, natural_h"

  @OBJ-10b @ui
  Scenario Outline: A dropped image fits the default size
    Given a board open for Alice
    When Alice drops a <width> by <height> image on the canvas
    Then the new image has size <w> by <h> in Alice's model

    Examples:
      | width | height | w   | h   |
      | 800   | 400    | 400 | 200 |
      | 400   | 800    | 200 | 400 |
      | 100   | 50     | 100 | 50  |

  @OBJ-10b @http
  Scenario: An image can be stretched freely
    Given Alice uploaded a 300 by 200 PNG
    And an image "Map" referencing that upload sized 300 by 200
    When Alice resizes "Map" to 50 by 500
    Then Bob receives an update of "Map" to 50 by 500

  @OBJ-14 @mapping @http
  Scenario: A line carries its props
    When Alice adds a line "Rope" from (0, 0) to (40, 20)
    Then Bob receives "Rope" with props "width, route, color, label, points"

  @OBJ-14 @mapping @http
  Scenario: A line can mix a free end and an attached end
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    When Alice adds a line "Rope" from (0, 0) to "Hall"
    Then Bob receives "Rope" with its first end Free
    And Bob receives "Rope" with its last end attached to "Hall"

  @OBJ-14 @mapping @http
  Scenario Outline: A line keeps its route
    When Alice adds a line "Rope" with route "<route>"
    Then Bob receives "Rope" with route "<route>"

    Examples:
      | route    |
      | straight |
      | elbow    |

  @OBJ-14b @OPS-10n @mapping @http
  Scenario: A line with a size is rejected
    When Alice adds a line "Rope" sized 5 by 5
    Then the op is rejected with status 422 and code "invalid_size"

  @OBJ-15 @poikinds @mapping @http
  Scenario: A POI carries its props
    When Alice adds a POI "Statue" at (0, 0) sized 10 by 10
    Then Bob receives "Statue" with props "shape, label, color"
    And "Statue" has shape "rect"

  @OBJ-15 @OBJ-16 @poikinds @mapping @http
  Scenario: A polygon POI carries its points
    When Alice adds a poly POI "Altar" at (0, 0) sized 20 by 20 with points (0, 0) (1, 0.5) (0, 1)
    Then Bob receives "Altar" with props "shape, label, color, points"
    And "Altar" has points (0, 0) (1, 0.5) (0, 1)

  @OBJ-15 @OBJ-15b @poikinds @mapping @http
  Scenario: A point POI has no size
    When Alice adds a point POI "Well" at (40, 30)
    Then Bob receives "Well" at (40, 30) sized 0 by 0
    And "Well" has shape "point"

  @OBJ-15b @OPS-10n @poikinds @mapping @http
  Scenario: A point POI with a size is rejected
    When Alice adds a point POI "Well" at (40, 30) sized 10 by 10
    Then the op is rejected with status 422 and code "invalid_size"

  @OBJ-17 @mapping @http
  Scenario Outline: A labelled object keeps its label offset
    When Alice adds a valid <kind> "Thing" with label offset (5, -3)
    Then Bob receives "Thing" with label offset (5, -3)

    Examples:
      | kind    |
      | room    |
      | poi     |
      | line    |
