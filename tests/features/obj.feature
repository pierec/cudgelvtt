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

  @OBJ-3 @SYNC-2 @http
  Scenario: A snapshot's meta holds the name, skull and scales
    When Carol joins the chamber
    And Carol connects
    Then Carol's snapshot meta has fields "name, skull, square_scale, hex_scale"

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

  @OBJ-4 @http
  Scenario: A new object takes the z freed by deleting the top
    Given a note "Low" at (0, 0) with z 3
    And a note "Top" at (0, 0) with z 7
    And Alice deleted "Top"
    When Alice adds a note "Next" at (0, 0) without a z
    Then Bob receives "Next" with z 4

  @OBJ-4 @http
  Scenario: A new object takes the z freed by lowering the top
    Given a note "Low" at (0, 0) with z 3
    And a note "Top" at (0, 0) with z 7
    And Alice changed the z of "Top" to 1
    When Alice adds a note "Next" at (0, 0) without a z
    Then Bob receives "Next" with z 4

  @OBJ-4 @OPS-12c @http
  Scenario: A rejected batch leaves the next z unchanged
    Given a note "Low" at (0, 0) with z 3
    And Alice sent a rejected batch adding a note "A" at (10, 10) and a note "B" inside the missing room "Nowhere"
    When Alice adds a note "Next" at (0, 0) without a z
    Then Bob receives "Next" with z 4

  @OBJ-4e @http
  Scenario: A new object above the z limit takes the limit
    Given a note "Top" at (0, 0) with z 9007199254740991
    When Alice adds a note "Next" at (0, 0) without a z
    Then Bob receives "Next" with z 9007199254740991

  @OBJ-4e @http
  Scenario: A new object above a z stored beyond the limit takes the limit
    Given a note "Old" at (0, 0) stored with z 9223372036854775807
    When Alice adds a note "Next" at (0, 0) without a z
    Then Bob receives "Next" with z 9007199254740991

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
      | frame   |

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
      | frame   |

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
    Then Bob receives "Scrap" with props "text, color, size, wrap"

  @OBJ-9 @OPS-10o @http
  Scenario: A note without wrap is rejected
    When Alice adds a note "Scrap" without wrap
    Then the op is rejected with status 400 and code "invalid_payload"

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
    Given a board open for Alice containing a note "Scrap" sized 15 by 5 with text "line after line after line after line after line after line"
    Then "Scrap" renders as clipped

  @OBJ-9d @ui
  Scenario: Fitting note text is not clipped
    Given a board open for Alice containing a note "Scrap" sized 200 by 200 with text "short"
    Then "Scrap" renders as not clipped

  @OBJ-9c @OBJ-9e @ui
  Scenario: A wrapped note line keeps its inner spaces
    Given a board open for Alice containing a note "Scrap" sized 25 by 50 with text "a  b  c  d  e  f  g  h  i  j  k  l"
    Then "Scrap" renders more than one line
    And the lines of "Scrap" together read its text

  @OBJ-9e @ui
  Scenario: A note keeps runs of spaces
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "HP   12"
    Then "Sheet" draws the line "HP   12"

  @OBJ-9e @ui
  Scenario: Every character of a note takes the same width
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text:
      """
      iiii
      MMMM
      """
    Then the two lines of "Sheet" are equally wide

  @OBJ-9e @ui
  Scenario: A tab in a note advances to the next tab stop
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with a tab between "ab" and "c"
    Then "Sheet" draws the line "ab  c"

  @OBJ-9l @ui
  Scenario: A long line of an unwrapped note stays one line
    Given a board open for Alice containing a note "Sheet" sized 60 by 200 with wrap off and text "the quick brown fox jumps over the lazy dog"
    Then "Sheet" renders exactly 1 line

  @OBJ-9l @OBJ-9d @ui
  Scenario: A line wider than an unwrapped note is clipped
    Given a board open for Alice containing a note "Sheet" sized 60 by 200 with wrap off and text "the quick brown fox jumps over the lazy dog"
    Then "Sheet" renders as clipped

  @OBJ-9f @ui
  Scenario Outline: A note line starting with one or two hashes and a space is a heading
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "<source>"
    Then "Sheet" draws the level <level> heading "Stats"

    Examples:
      | source   | level |
      | # Stats  | 1     |
      | ## Stats | 2     |

  @OBJ-9f @ui
  Scenario: Three hashes are drawn as written
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "### Stats"
    Then "Sheet" draws the line "### Stats"

  @OBJ-9f @ui
  Scenario: A hash without a space is drawn as written
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "#3 sword"
    Then "Sheet" draws the line "#3 sword"

  @OBJ-9f @ui
  Scenario: Four hashes are drawn as written
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "#### Stats"
    Then "Sheet" draws the line "#### Stats"

  @OBJ-9f @OBJ-9k @ui
  Scenario: A heading line is taller than a body line
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text:
      """
      # Stats
      HP 12
      """
    Then the heading of "Sheet" is taller than its body line

  @OBJ-9f @OBJ-9k @ui
  Scenario: A level-1 heading is taller than a level-2 heading
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text:
      """
      # Stats
      ## Gear
      HP 12
      """
    Then the level 1 heading of "Sheet" is taller than its level 2 heading

  @OBJ-9f @OBJ-9k @ui
  Scenario: A level-2 heading is taller than a body line
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text:
      """
      ## Gear
      HP 12
      """
    Then the level 2 heading of "Sheet" is taller than its body line

  @OBJ-9g @ui
  Scenario: Text between double asterisks is drawn bold
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "HP **12** of 20"
    Then "Sheet" draws the line "HP 12 of 20" with "12" bold

  @OBJ-9g @ui
  Scenario: An unclosed double asterisk is drawn as written
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "HP **12"
    Then "Sheet" draws the line "HP **12"

  @OBJ-9g @OBJ-9k @ui
  Scenario: Bold markers take no width
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text:
      """
      **HP** 12
      HP 12
      """
    Then the two lines of "Sheet" are equally wide

  @OBJ-9h @ui
  Scenario: A line of dashes is drawn as a rule
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text:
      """
      above
      ---
      below
      """
    Then "Sheet" draws a rule as its line 2

  @OBJ-9h @ui
  Scenario: A table separator row is not a rule
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "|---|---|"
    Then "Sheet" draws the line "|---|---|"

  @OBJ-9i @ui
  Scenario Outline: A backslash keeps a marker as written
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "<source>"
    Then "Sheet" draws the line "<drawn>"

    Examples:
      | source       | drawn      |
      | \# Stats     | # Stats    |
      | HP \**12**   | HP **12**  |
      | \---         | ---        |
      | \->Title<-   | ->Title<-  |
      | C:\temp      | C:\temp    |

  @OBJ-9n @ui
  Scenario: A line between arrow markers is drawn centered
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "->Title<-"
    Then "Sheet" draws the centered line "Title"

  @OBJ-9o @OBJ-9e @ui
  Scenario: Spaces just inside the arrow markers are dropped
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "->  Title  <-"
    Then "Sheet" draws the centered line "Title"

  @OBJ-9n @OBJ-9g @ui
  Scenario: A centered line can hold bold text
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "->HP **12**<-"
    Then "Sheet" draws the centered line "HP 12" with "12" bold

  @OBJ-9n @OBJ-9c @ui
  Scenario: Each wrapped piece of a centered line is centered on its own text
    Given a board open for Alice containing a note "Scrap" sized 60 by 200 with text "->the quick brown fox jumps over the lazy dog<-"
    Then "Scrap" renders more than one line
    And every line of "Scrap" is centered on its own text

  @OBJ-9n @OBJ-9f @ui
  Scenario: A heading line can be centered
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "## ->Gear<-"
    Then "Sheet" draws the centered level 2 heading "Gear"

  @OBJ-9n @OBJ-9f @ui
  Scenario: A hash inside the arrow markers is drawn as written
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "-># Title<-"
    Then "Sheet" draws the centered line "# Title"

  @OBJ-9n @OBJ-9h @ui
  Scenario: Dashes inside the arrow markers are not a rule
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "->---<-"
    Then "Sheet" draws the centered line "---"

  @OBJ-9n @ui
  Scenario Outline: A line with one arrow marker is drawn as written
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "<source>"
    Then "Sheet" draws the line "<source>"

    Examples:
      | source  |
      | ->Title |
      | Title<- |

  @OBJ-9n @ui
  Scenario: An indented line in arrow markers is drawn as written
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "  ->Title<-"
    Then "Sheet" draws the line "  ->Title<-"

  @OBJ-9n @OBJ-9g @ui
  Scenario: Bold around the arrow markers leaves them as written
    Given a board open for Alice containing a note "Sheet" sized 300 by 100 with text "**->Title<-**"
    Then "Sheet" draws the line "->Title<-" with "->Title<-" bold

  @OBJ-9p @OBJ-9l @ui
  Scenario: A centered line wider than an unwrapped note starts at its left edge
    Given a board open for Alice containing a note "Sheet" sized 60 by 200 with wrap off and text "->the quick brown fox jumps over the lazy dog<-"
    Then "Sheet" draws the centered line "the quick brown fox jumps over the lazy dog" from its left edge

  @OBJ-9j @UI-12 @ui
  Scenario: Other markup in a note is drawn as written
    Given a board open for Alice containing a note "Sheet" sized 600 by 100 with text "<img src=x onerror=window.pwned=1> *it* _it_ [a](b)"
    Then "Sheet" draws the line "<img src=x onerror=window.pwned=1> *it* _it_ [a](b)"
    And the page has not run injected markup

  @OBJ-9k @OBJ-9d @ui
  Scenario: A heading counts its larger height toward clipping
    Given a board open for Alice containing a note "Sheet" sized 300 by 200 with text:
      """
      # Stats
      HP 12
      AC 14
      """
    When another member resizes "Sheet" to fit its lines as body lines
    Then "Sheet" renders as clipped

  @OBJ-10 @http
  Scenario: An image references its uploaded file
    Given Alice uploaded a 300 by 200 PNG
    When Alice adds an image "Map" referencing that upload
    Then Bob receives "Map" with props "file, natural_w, natural_h, label"

  @OBJ-10b @ui
  Scenario Outline: A dropped image fits the default size
    Given a board open for Alice
    When Alice drops a <width> by <height> image on the canvas
    Then the new image has size <w> by <h> in Alice's model

    Examples:
      | width | height | w   | h   |
      | 800   | 400    | 100 | 50  |
      | 400   | 800    | 50  | 100 |
      | 100   | 60     | 25  | 15  |

  @OBJ-14 @curves @mapping @http
  Scenario: A line carries its props
    When Alice adds a line "Rope" from (0, 0) to (40, 20)
    Then Bob receives "Rope" with props "weight, dash, color, label, points"

  @OBJ-14 @mapping @http
  Scenario: A line can mix a free end and an attached end
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    When Alice adds a line "Rope" from (0, 0) to "Hall"
    Then Bob receives "Rope" with its first end Free
    And Bob receives "Rope" with its last end attached to "Hall"

  @OBJ-14 @curves @mapping @http
  Scenario Outline: A line keeps its style
    When Alice adds a line "Rope" with weight "<weight>" and dash "<dash>"
    Then Bob receives "Rope" with weight "<weight>" and dash "<dash>"

    Examples:
      | weight | dash   |
      | hair   | dashed |
      | bold   | dotted |

  @OBJ-14 @OBJ-14c @curves @mapping @http
  Scenario: A line keeps its bends
    When Alice adds a line "Rope" from (0, 0) to (200, 0) bending at (50, 40) (150, -40)
    Then Bob receives "Rope" with bends at (50, 40) (150, -40)

  @OBJ-14 @OBJ-14d @decorations @mapping @http
  Scenario Outline: A line keeps its decorations
    When Alice adds a line "Rope" with decorations "<decorations>"
    Then Bob receives "Rope" with decorations "<decorations>"

    Examples:
      | decorations     |
      | double          |
      | crossed         |
      | double, crossed |

  @OBJ-14d @decorations @mapping @http
  Scenario: An empty decorations list is not kept
    When Alice adds a line "Rope" with an empty decorations list
    Then Bob receives "Rope" with props "weight, dash, color, label, points"

  @OBJ-14e @decorations @mapping @http
  Scenario: A line's decorations are listed in a fixed order
    When Alice adds a line "Rope" with decorations "crossed, double"
    Then Bob receives "Rope" with decorations "double, crossed"

  @OBJ-14d @decorations @mapping @http
  Scenario: A snapshot keeps a line's decorations
    Given a line "Rope" from (0, 0) to (40, 20) with decorations "double, crossed"
    When Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has "Rope" with decorations "double, crossed"

  @OBJ-14c @curves @mapping @http
  Scenario: A line without bends carries no bends
    When Alice adds a line "Rope" from (0, 0) to (40, 20)
    Then Bob receives "Rope" without bends

  @OBJ-14b @OPS-10n @mapping @http
  Scenario: A line with a size is rejected
    When Alice adds a line "Rope" sized 5 by 5
    Then the op is rejected with status 422 and code "invalid_size"

  @OBJ-15 @poikinds @mapping @http
  Scenario: A POI carries its props
    When Alice adds a POI "Statue" at (0, 0) sized 10 by 10
    Then Bob receives "Statue" with props "shape, label, color"
    And "Statue" has shape "rect"

  @OBJ-15 @poikinds @mapping @http
  Scenario: An ellipse POI carries its shape
    When Alice adds an ellipse POI "Altar" at (0, 0) sized 20 by 20
    Then Bob receives "Altar" with props "shape, label, color"
    And "Altar" has shape "ellipse"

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

  @OBJ-15 @OBJ-15c @poiicons @mapping @http
  Scenario Outline: A POI keeps its icon
    When Alice adds a POI "Statue" at (0, 0) sized 10 by 10 with icon "<icon>"
    Then Bob receives "Statue" with icon "<icon>"

    Examples:
      | icon     |
      | circle   |
      | square   |
      | triangle |
      | diamond  |
      | star     |
      | cross    |

  @OBJ-15c @poiicons @poikinds @mapping @http
  Scenario: A point POI keeps its icon
    When Alice adds a point POI "Well" at (40, 30) with icon "star"
    Then Bob receives "Well" with icon "star"

  @OBJ-15c @poiicons @mapping @http
  Scenario: A snapshot keeps a POI's icon
    Given a POI "Statue" at (0, 0) sized 10 by 10 with icon "cross"
    When Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has "Statue" with icon "cross"

  @OBJ-17 @mapping @http
  Scenario Outline: A labelled object keeps its label offset
    When Alice adds a valid <kind> "Thing" with label offset (5, -3)
    Then Bob receives "Thing" with label offset (5, -3)

    Examples:
      | kind    |
      | room    |
      | poi     |
      | line    |
      | image   |
      | frame   |
