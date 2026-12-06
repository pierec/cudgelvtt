@ops
Feature: Operations
  Ops change the board. The server orders, validates, and deduplicates them.

  Background:
    Given a chamber with Alice and Bob connected

  @OPS-1 @OPS-2 @API-2 @http
  Scenario: An add op applies
    When Alice adds a note "Scrap" at (1, 2)
    Then the op is applied
    And Bob receives "Scrap" at (1, 2)

  @OPS-2 @http
  Scenario: A duplicate live id is rejected
    Given a note "Scrap" at (1, 2)
    When Alice adds another object with the id of "Scrap"
    Then the op is rejected with status 409 and code "duplicate_id"

  @OPS-2b @http
  Scenario: A deleted id can be added again
    Given a note "Scrap" at (1, 2)
    And Alice deleted "Scrap"
    When Alice adds another object with the id of "Scrap"
    Then the op is applied

  @OPS-17 @http
  Scenario Outline: An object id that is not a canonical uuid is rejected
    When Alice adds a note with the object id <id>
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | form            | id                                                                  |
      | empty           | ""                                                                  |
      | short           | "a"                                                                 |
      | uppercase       | "0F8FAD5B-D9CB-469F-A165-70867728950E"                              |
      | without hyphens | "0f8fad5bd9cb469fa16570867728950e"                                  |
      | in braces       | "{0f8fad5b-d9cb-469f-a165-70867728950e}"                            |
      | 65 bytes        | "0f8fad5b-d9cb-469f-a165-70867728950e-0f8fad5bd9cb469fa16570867728" |
      | number          | 5                                                                   |

  @OPS-17 @http
  Scenario Outline: An object id of any uuid version is accepted
    When Alice adds a note with the object id "<id>"
    Then the op is applied

    Examples:
      | version | id                                   |
      | 7       | 01937a4c-5e2b-7c3d-9a1f-2b3c4d5e6f70 |
      | nil     | 00000000-0000-0000-0000-000000000000 |

  @OPS-17 @OPS-12c @http
  Scenario: A batched add with a malformed object id is rejected
    When Alice sends a batch adding a note "A" at (10, 10) and a note with the object id "a"
    Then the op is rejected with status 400 and code "invalid_payload"
    And Bob receives no op within 1 second

  @OPS-18 @http
  Scenario Outline: Note text holding a control character is refused
    When Alice adds a note "Hub" at (0, 0) with text of the characters U+0041, <character> and U+0042
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | character |
      | U+0000    |
      | U+0008    |
      | U+000B    |
      | U+000D    |
      | U+001F    |
      | U+007F    |
      | U+0080    |
      | U+009F    |
      | U+2028    |
      | U+2029    |

  @OPS-18 @http
  Scenario Outline: A label holding a control character is refused
    When Alice adds a valid <kind> "Hub" labelled with the characters U+0041, <character> and U+0042
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | kind  | character |
      | room  | U+0001    |
      | frame | U+007F    |
      | poi   | U+009B    |
      | line  | U+2028    |

  @OPS-18 @http
  Scenario: A text change holding a control character is refused
    Given a note "Hub" at (0, 0) with text "AB"
    When Alice changes the text of "Hub" to the characters U+0041, U+0007 and U+0042
    Then the op is rejected with status 400 and code "invalid_payload"

  @OPS-18 @OPS-12c @http
  Scenario: A batch holding a note with a control character is refused
    When Alice sends a batch adding a note "A" at (10, 10) with text of the characters U+0041 and U+0007 and a note "B" at (50, 10)
    Then the op is rejected with status 400 and code "invalid_payload"
    And Bob receives no op within 1 second

  @OPS-18 @http
  Scenario: A note keeps tabs and line breaks in its text
    When Alice adds a note "Hub" at (0, 0) with text of the characters U+0041, U+0009, U+0042, U+000A and U+0043
    Then the op is applied
    And Bob receives "Hub" with text of the characters U+0041, U+0009, U+0042, U+000A and U+0043

  @OPS-18 @http
  Scenario: A label keeps tabs and line breaks
    When Alice adds a valid room "Hub" labelled with the characters U+0041, U+0009, U+0042, U+000A and U+0043
    Then the op is applied

  @OPS-18 @http
  Scenario: A note stored with control characters still moves
    Given a note "Hub" at (0, 0) stored with text of the characters U+0041, U+000B and U+0042
    When Alice moves "Hub" to (20, 0)
    Then the op is applied

  @OPS-18b @http
  Scenario Outline: An op id holding a control character is refused
    When Alice adds a note with an op id of the characters U+0041, <character> and U+0042
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | character |
      | U+0009    |
      | U+000A    |
      | U+0001    |
      | U+009B    |
      | U+2028    |

  @OPS-18c @http
  Scenario: A revert puts back text stored with control characters
    Given a note "Hub" at (0, 0) stored with text of the characters U+0041, U+000B and U+0042
    And Alice changed the text of "Hub" to "AB"
    When Alice reverts her last op
    Then the op is applied
    And Bob receives "Hub" with text of the characters U+0041, U+000B and U+0042

  @OPS-19 @http
  Scenario Outline: An add with a z beyond the limit is refused
    When Alice adds a note "Far" at (0, 0) with z <z>
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | z                 |
      | 9007199254740992  |
      | -9007199254740992 |

  @OPS-19 @OBJ-4b @http
  Scenario Outline: A z at the limit is kept
    When Alice adds a note "Edge" at (0, 0) with z <z>
    Then Bob receives "Edge" with z <z>

    Examples:
      | z                 |
      | 9007199254740991  |
      | -9007199254740991 |

  @OPS-19 @http
  Scenario: An update moving z beyond the limit is refused
    Given a note "Top" at (0, 0) with z 7
    When Alice changes the z of "Top" to 9007199254740992
    Then the op is rejected with status 400 and code "invalid_payload"

  @OPS-19 @http
  Scenario: An object stored with a z beyond the limit still moves
    Given a note "Old" at (0, 0) stored with z 9223372036854775807
    When Alice moves "Old" to (20, 0)
    Then the op is applied

  @OPS-19b @http
  Scenario: A revert puts back a z stored beyond the limit
    Given a note "Old" at (0, 0) stored with z 9223372036854775807
    And Alice changed the z of "Old" to 5
    When Alice reverts her last op
    Then the op is applied
    And Bob receives "Old" with z 9223372036854775807

  @OPS-1 @OPS-3 @API-2 @http
  Scenario: An update changes only the patched fields
    Given a note "Scrap" at (1, 2) sized 30 by 40
    When Alice patches "Scrap" with x 9
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has "Scrap" at (9, 2) sized 30 by 40

  @OPS-3b @http
  Scenario: A props patch replaces all props
    Given a note "Scrap" with text "old", color "#aa0000", and size 12
    When Alice patches the props of "Scrap" with text "new", color "#0000aa", size 14, and wrap off
    Then Bob receives an update of "Scrap" with exactly props text "new", color "#0000aa", size 14, wrap off

  @OPS-3b @OPS-10o @http
  Scenario: A partial props patch is invalid
    Given a note "Scrap" with text "old", color "#aa0000", and size 12
    When Alice patches the props of "Scrap" with only text "new"
    Then the op is rejected with status 400 and code "invalid_payload"

  @OPS-4 @OPS-10h @http
  Scenario Outline: A patch cannot change an immutable field
    Given a note "Scrap" at (1, 2)
    When Alice patches "Scrap" with field "<field>"
    Then the op is rejected with status 422 and code "immutable_field"

    Examples:
      | field |
      | id    |
      | kind  |

  @OPS-3c @http
  Scenario: An update names the kind of its object
    Given a POI "Gate" at (0, 0) sized 10 by 10
    When Alice changes the shape of "Gate" to "poly"
    Then Bob receives "Gate" with props "shape, label, color, points"

  @OPS-3c @OPS-11 @http
  Scenario: An update naming another kind is rejected
    Given a POI "Gate" at (0, 0) sized 10 by 10
    When Alice moves "Gate" naming the kind "room"
    Then the op is rejected with status 422 and code "kind_mismatch"

  @OPS-3c @OPS-10o @http
  Scenario: An update without a kind is rejected
    Given a POI "Gate" at (0, 0) sized 10 by 10
    When Alice moves "Gate" naming no kind
    Then the op is rejected with status 400 and code "invalid_payload"

  @OPS-5 @http
  Scenario Outline: An op on an unknown id is a silent no-op
    When Alice sends <op> naming an unknown id
    Then the response is status 200 with a null seq
    And Bob receives no op within 1 second

    Examples:
      | op        |
      | an update |
      | a delete  |

  @OPS-1 @OPS-7 @API-2 @http
  Scenario: A meta op updates the stored chamber meta
    When Alice renames the chamber to "The Drowned Hall"
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has the chamber name "The Drowned Hall"

  @OPS-8 @http
  Scenario: A retried op returns its original seq
    When Alice adds a note "Scrap" at (1, 2) with op id "op-1"
    And Alice resubmits op id "op-1"
    Then both responses carry the same seq
    And Bob receives exactly 1 op

  @OPS-8 @http
  Scenario: Op ids are scoped to the sending client
    When Alice adds a note "A" at (1, 2) with op id "op-1"
    And Bob adds a note "B" at (3, 4) with op id "op-1"
    Then both ops are applied with different seqs

  @OPS-8b @http
  Scenario: A rejected op is evaluated afresh on retry
    Given Alice's op "op-1" was rejected for naming the missing parent "Later"
    And a rect room "Later" at (0, 0) sized 40 by 20
    When Alice resubmits op id "op-1"
    Then the op is applied

  @OPS-8c @http
  Scenario: A retry within a minute returns the original seq
    When Alice adds a note "Scrap" at (1, 2) with op id "op-1"
    And Alice resubmits op id "op-1" after 59000 ms pending
    Then both responses carry the same seq
    And Bob receives exactly 1 op

  @OPS-8c @http
  Scenario: An op pending over a minute is rejected
    When Alice adds a note after 60001 ms pending
    Then the op is rejected with status 409 and code "stale_op"

  @OPS-10s @http
  Scenario Outline: An out-of-range op id is rejected
    When Alice adds a note with an op id of <length> bytes
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | length |
      | 0      |
      | 65     |

  @OPS-10s @http
  Scenario: A 64-byte op id is accepted
    When Alice adds a note with an op id of 64 bytes
    Then the op is applied

  @OBJ-13 @OPS-10t @http
  Scenario Outline: A color that is not six hex digits is rejected
    When Alice adds a <kind> with color "<color>"
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | kind  | color                           |
      | note  | red                             |
      | note  | #abc                            |
      | note  | #12345g                         |
      | note  | #1234567                        |
      | note  | 123456                          |
      | note  | url(http://example.test/x.png)  |
      | room  | red                             |

  @OBJ-13 @OPS-10t @mapping @http
  Scenario Outline: A line or POI color that is not six hex digits is rejected
    When Alice adds a <kind> with color "red"
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | kind    |
      | line    |
      | poi     |

  @OBJ-13 @OPS-10t @http
  Scenario: A props patch with a malformed color is rejected
    Given a note "Scrap" with text "old", color "#aa0000", and size 12
    When Alice patches the props of "Scrap" with text "new", color "url(http://example.test/x.png)", and size 14
    Then the op is rejected with status 400 and code "invalid_payload"

  @OBJ-13 @http
  Scenario Outline: A six-digit hex color is accepted
    When Alice adds a note with color "<color>"
    Then the op is applied

    Examples:
      | color   |
      | #a1b2c3 |
      | #A1B2C3 |

  @OPS-9 @http
  Scenario: Seq numbers are contiguous from 1
    When Alice adds 5 notes
    Then the responses carry seqs "1, 2, 3, 4, 5"

  @OPS-9 @http
  Scenario: Rejected ops consume no seq
    Given a note "Scrap" at (1, 2)
    When Alice sends an op that is rejected
    And Alice adds a note "Next" at (3, 4)
    Then the response carries seq 2

  @OPS-9b @http
  Scenario: The later of two updates to a field wins
    Given a note "Scrap" at (1, 2)
    When Alice patches "Scrap" with x 10
    And Bob patches "Scrap" with x 20
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has "Scrap" at (20, 2)

  @OPS-9b @http
  Scenario: Updates to different fields both survive
    Given a note "Scrap" at (1, 2)
    When Alice patches "Scrap" with x 10
    And Bob patches "Scrap" with y 20
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has "Scrap" at (10, 20)

  @OPS-10 @http
  Scenario: A rejected op leaves no trace
    When Alice adds an object of kind "statue"
    Then the op is rejected with status 422 and code "unknown_kind"
    And Bob receives no op within 1 second

  @OPS-14 @http
  Scenario: A parent naming no object is rejected
    When Alice adds a note "Scrap" with parent "Nowhere"
    Then the op is rejected with status 422 and code "parent_not_container"

  @OPS-10y @mapping @http
  Scenario: Attaching to an unknown object is rejected
    When Alice adds a line "Rope" from (0, 0) to "Nowhere"
    Then the op is rejected with status 422 and code "invalid_attachment"

  @OPS-10y @mapping @http
  Scenario: Attaching to a deleted object is rejected
    Given a note "Scrap" at (0, 0)
    And Alice deleted "Scrap"
    When Alice adds a line "Rope" from (0, 0) to "Scrap"
    Then the op is rejected with status 422 and code "invalid_attachment"

  @OPS-10g @http
  Scenario: An unknown kind is rejected
    When Alice adds an object of kind "statue"
    Then the op is rejected with status 422 and code "unknown_kind"

  @OPS-7 @OPS-10o @http
  Scenario: A meta patch naming a grid period is rejected
    When Alice sends a meta patch with grid period 25
    Then the op is rejected with status 400 and code "invalid_payload"

  @OPS-10n @http
  Scenario Outline: A non-positive size is rejected
    When Alice adds a note sized <w> by <h>
    Then the op is rejected with status 422 and code "invalid_size"

    Examples:
      | w  | h  |
      | 0  | 10 |
      | 10 | 0  |
      | -1 | 10 |

  @OPS-10n @poikinds @mapping @http
  Scenario Outline: A sized POI without a size is rejected
    When Alice adds <article> <shape> POI "Gate" at (40, 30) sized 0 by 0
    Then the op is rejected with status 422 and code "invalid_size"

    Examples:
      | article | shape   |
      | a       | rect    |
      | an      | ellipse |

  @OPS-10o @http
  Scenario Outline: A malformed op is rejected
    When Alice posts the op body <body>
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | body                             |
      | that is not JSON                 |
      | with no op_id                    |
      | with an unknown op type          |
      | with an unknown field            |
      | with a string for x              |
      | with an unknown shape            |
      | with the non-finite number 1e999 |

  @OPS-10o @poikinds @mapping @http
  Scenario: A point room is rejected
    When Alice adds a point room "Hall" at (0, 0) sized 40 by 20
    Then the op is rejected with status 400 and code "invalid_payload"

  @OPS-10o @OBJ-15c @poiicons @mapping @http
  Scenario Outline: A malformed POI icon is rejected
    When Alice adds a POI "Statue" at (0, 0) sized 10 by 10 whose icon is <icon>
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | icon    |
      | "skull" |
      | "none"  |
      | null    |
      | 1       |

  @OPS-10o @OBJ-15c @poiicons @mapping @http
  Scenario Outline: Only a POI carries an icon
    When Alice adds a valid <kind> "Thing" with icon "star"
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | kind  |
      | room  |
      | frame |
      | line  |
      | image |
      | note  |

  @OPS-10o @curves @mapping @http
  Scenario Outline: An unknown line weight or dash is rejected
    When Alice adds a line "Rope" with <prop> "<value>"
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | prop   | value   |
      | weight | heavy   |
      | dash   | dashdot |

  @OPS-10o @decorations @mapping @http
  Scenario Outline: A malformed line decoration is rejected
    When Alice adds a line "Rope" whose decorations are <malformed>
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | malformed               |
      | an unknown value        |
      | not a list              |
      | a list holding a number |

  @OPS-13 @decorations @mapping @http
  Scenario: A repeated line decoration is rejected
    When Alice adds a line "Rope" with decorations "double, double"
    Then the op is rejected with status 400 and code "invalid_payload"

  @OPS-10o @curves @mapping @http
  Scenario Outline: A line carrying a retired prop is rejected
    When Alice adds a line "Rope" carrying the retired prop "<prop>"
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | prop  |
      | width |
      | route |

  @OPS-10o @curves @mapping @http
  Scenario: A line bend attached to an object is rejected
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    When Alice adds a line "Rope" with a bend attached to "Hall"
    Then the op is rejected with status 400 and code "invalid_payload"

  @OPS-10o @mapping @http
  Scenario: A line end addressing a wall is rejected
    When Alice posts the op body with a line end carrying a side
    Then the op is rejected with status 400 and code "invalid_payload"

  @OPS-10x @mapping @http
  Scenario Outline: A line holds exactly two ends
    When Alice adds a line with <n> ends
    Then the op is rejected with status 422 and code "invalid_line"

    Examples:
      | n |
      | 1 |
      | 3 |

  @OPS-10x @curves @mapping @http
  Scenario: A line holds at most 32 bends
    When Alice adds a line "Rope" with 33 bends
    Then the op is rejected with status 422 and code "invalid_line"

  @OPS-10x @curves @mapping @http
  Scenario: A line with 32 bends is accepted
    When Alice adds a line "Rope" with 32 bends
    Then the op is applied

  @OPS-10z @mapping @http
  Scenario Outline: A polygon needs 3 to 64 points
    When Alice adds a poly <kind> with <n> points
    Then the op is rejected with status 422 and code "invalid_polygon"

    Examples:
      | kind  | n  |
      | room  | 2  |
      | room  | 65 |
      | poi   | 2  |
      | poi   | 65 |

  @OPS-10z @mapping @http
  Scenario Outline: A polygon may have 3 to 64 points
    When Alice adds a poly room with <n> points
    Then the op is applied

    Examples:
      | n  |
      | 3  |
      | 64 |

  @OPS-10z @mapping @http
  Scenario Outline: A polygon point lies within the box
    When Alice adds a poly room "Hall" at (0, 0) sized 40 by 20 with points <points>
    Then the op is rejected with status 422 and code "invalid_polygon"

    Examples:
      | points                     |
      | (0, 0) (1.5, 0) (0.5, 1)   |
      | (0, -0.1) (1, 0) (0.5, 1)  |

  @OPS-10z @mapping @http
  Scenario: Only a polygon carries points
    When Alice adds a rect room "Hall" at (0, 0) sized 40 by 20 with points (0, 0) (1, 0) (0.5, 1)
    Then the op is rejected with status 422 and code "invalid_polygon"

  @OPS-10z @poikinds @mapping @http
  Scenario: An ellipse POI carrying points is rejected
    When Alice adds an ellipse POI "Altar" at (0, 0) sized 20 by 20 with points (0, 0) (1, 0) (0.5, 1)
    Then the op is rejected with status 422 and code "invalid_polygon"

  @OPS-10z @mapping @http
  Scenario: A shape changed away from a polygon must drop its points
    Given a poly room "Hall" at (0, 0) sized 40 by 20 with points (0, 0) (1, 0) (0.5, 1)
    When Alice changes the shape of "Hall" to "rect" keeping its points
    Then the op is rejected with status 422 and code "invalid_polygon"

  @OPS-10q @http
  Scenario: An image must reference a stored upload
    When Alice adds an image referencing a file that was never uploaded
    Then the op is rejected with status 422 and code "unknown_image"

  @OBJ-10 @OPS-10o @http
  Scenario: An image without a label is rejected
    Given Alice uploaded a 300 by 200 PNG
    When Alice adds an image "Map" referencing that upload without a label
    Then the op is rejected with status 400 and code "invalid_payload"

  @OPS-10r @http
  Scenario: A meta rename obeys the name limits
    When Alice renames the chamber to an empty name
    Then the op is rejected with status 422 and code "invalid_name"

  @OPS-10r @CHAM-1k @http
  Scenario Outline: A meta rename holding a control character is rejected
    When Alice renames the chamber to the characters U+0041, <character> and U+0042
    Then the op is rejected with status 422 and code "invalid_name"

    Examples:
      | character |
      | U+0009    |
      | U+000A    |
      | U+0007    |
      | U+2029    |

  @OPS-12 @API-2 @http
  Scenario: A batch applies its ops as one op
    When Alice sends a batch adding a note "A" at (10, 10) and a note "B" at (50, 10)
    Then the op is applied
    And Bob receives "B" at (50, 10)

  @OPS-12b @http
  Scenario: A batch validates each op after the ones before it
    When Alice sends a batch adding a room "Hall" at (100, 100) and a note "Scrap" at (5, 6) inside it
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has "Scrap" at (5, 6) inside "Hall"

  @OPS-12c @http
  Scenario: A batch is rejected with the code of its rejected op
    When Alice sends a batch adding a note "A" at (10, 10) and a note "B" inside the missing room "Nowhere"
    Then the op is rejected with status 422 and code "parent_not_container"

  @OPS-12c @http
  Scenario: A rejected op rejects the whole batch
    When Alice sends a batch adding a note "A" at (10, 10) and a note "B" inside the missing room "Nowhere"
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has 0 objects

  @OPS-12d @http
  Scenario: A batch skips an op on a vanished object
    Given a note "Scrap" at (1, 2)
    When Alice sends a batch moving "Scrap" to (30, 40) and deleting an unknown id
    Then the op is applied
    And Bob receives "Scrap" at (30, 40)

  @OPS-12d @http
  Scenario: A batch of only vanished objects is a no-op
    When Alice sends a batch deleting 2 unknown ids
    Then the response is status 200 with a null seq
    And Bob receives no op within 1 second

  @OPS-12e @http
  Scenario: A resubmitted batch applies once
    When Alice sends a batch with op id "b-1" adding a note "A" at (10, 10) and a note "B" at (50, 10)
    And Alice resubmits op id "b-1"
    Then both responses carry the same seq

  @OPS-12f @http
  Scenario Outline: A malformed batch is rejected
    When Alice sends a batch <content>
    Then the op is rejected with status 400 and code "invalid_payload"

    Examples:
      | content                     |
      | with no ops                 |
      | holding a meta              |
      | holding a batch             |
      | holding an op with an op id |
      | holding an op with an age   |
      | holding an op with effects  |
      | holding a revert            |

  @OPS-16 @API-2 @http
  Scenario: A revert puts back a moved object
    Given a note "Scrap" at (40, 40)
    And Alice moved "Scrap" to (150, 120)
    When Alice reverts her last op
    Then the op is applied
    And Bob receives "Scrap" at (40, 40)

  @OPS-16 @http
  Scenario: A revert re-adds a deleted room with its children and lines
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And a note "Scrap" at (5, 6) sized 10 by 10 inside "Hall"
    And a line "Rope" from (300, 300) to "Hall"
    And Alice deleted "Hall"
    When Alice reverts her last op
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has "Scrap" at (5, 6) inside "Hall"
    And Carol's snapshot has "Rope" with its last end attached to "Hall"

  @OPS-16 @http
  Scenario: A revert of a batch applies as one op
    Given a note "A" at (10, 10)
    And a note "B" at (50, 10)
    And Alice sent a batch moving "A" to (10, 90) and "B" to (50, 90)
    When Alice reverts her last op
    Then Bob receives exactly 1 op
    And Bob receives "A" at (10, 10)
    And Bob receives "B" at (50, 10)

  @OPS-16c @API-4 @http
  Scenario: A revert of an object changed since is refused
    Given a note "Scrap" at (40, 40)
    And Alice moved "Scrap" to (150, 120)
    And Bob moved "Scrap" to (200, 150)
    When Alice reverts her last op
    Then the op is rejected with status 409 and code "revert_superseded"

  @OPS-16c @http
  Scenario: A revert of an object deleted since is refused
    Given a note "Scrap" at (40, 40)
    And Alice moved "Scrap" to (150, 120)
    And Bob deleted "Scrap"
    When Alice reverts her last op
    Then the op is rejected with status 409 and code "revert_superseded"

  @OPS-16b @http
  Scenario: A revert passes once the change in its way is reverted
    Given a note "Scrap" at (40, 40)
    And Alice moved "Scrap" to (150, 120)
    And Bob moved "Scrap" to (200, 150)
    And Bob reverted his last op
    When Alice reverts her last op
    Then the op is applied
    And Bob receives "Scrap" at (40, 40)

  @OPS-16b @http
  Scenario: Reverting a revert puts the op back
    Given a note "Scrap" at (40, 40)
    And Alice moved "Scrap" to (150, 120)
    And Alice reverted her last op
    When Alice reverts her last op
    Then the op is applied
    And Bob receives "Scrap" at (150, 120)

  @OPS-16d @API-4 @http
  Scenario Outline: A revert of a seq without a record is refused
    Given Alice renamed the chamber to "The Sunken Vault"
    When Alice reverts <target>
    Then the op is rejected with status 409 and code "revert_expired"

    Examples:
      | target                |
      | her last op           |
      | a seq not yet applied |

  @OPS-16e @http
  Scenario: A revert is validated like any op
    Given a rect room "Hall" at (100, 100) sized 40 by 20
    And a note "Scrap" at (5, 6) inside "Hall"
    And Alice moved "Scrap" out of "Hall" to (300, 300)
    And Bob deleted "Hall"
    When Alice reverts her last op
    Then the op is rejected with status 422 and code "parent_not_container"

  @OPS-16f @http
  Scenario: A member may revert another member's op
    Given a note "Scrap" at (40, 40)
    And Alice moved "Scrap" to (150, 120)
    When Bob reverts Alice's last op
    Then the op is applied
    And Alice receives "Scrap" at (40, 40)

  @OPS-16g @http
  Scenario: A revert removing a POI frees the lines attached to it since
    Given Alice added a POI "Gate" at (150, 120) sized 10 by 10
    And a line "Rope" from (200, 160) to "Gate"
    When Alice reverts her last op
    Then the op is applied
    And Bob receives "Rope" with its last end Free

  @OPS-16g @http
  Scenario: A revert removing a room takes the objects added to it since
    Given Alice added a rect room "Hall" at (100, 100) sized 40 by 20
    And a note "Scrap" at (5, 6) inside "Hall"
    When Alice reverts her last op
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has no "Scrap"

  @OPS-16g @http
  Scenario: Reverting a room drawn around an object leaves the object in place
    Given a note "Scrap" at (110, 110)
    And Alice sent a batch adding a rect room "Hall" at (100, 100) sized 40 by 20 and moving "Scrap" into it at (10, 10)
    When Alice reverts her last op
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has "Scrap" at (110, 110) with no parent
    And Carol's snapshot has no "Hall"

  @OPS-16h @http
  Scenario: A revert that would change an object's kind is refused
    Given a POI "Gate" at (150, 120) sized 10 by 10
    And Alice sent a batch deleting "Gate" and adding a note with its id
    When Alice reverts her last op
    Then the op is rejected with status 422 and code "kind_mismatch"
