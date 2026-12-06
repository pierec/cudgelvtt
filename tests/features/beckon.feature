@beckon
Feature: Beckon
  A member calls the other members' attention to one object or one point on the board.

  @BECKON-6 @BECKON-8 @API-1 @http
  Scenario: A beckon at a point reaches another member
    Given a chamber with Alice and Bob connected
    When Alice beckons to the point (40, 30)
    Then the beckon is accepted
    And Bob receives a beckon from "Alice" to the point (40, 30)

  @BECKON-6 @BECKON-2 @http
  Scenario: An object beckon reaches another member as sent
    Given a chamber with Alice and Bob connected
    When Alice beckons to "Well" at (10.125, 20) sized 30 by 40
    Then Bob receives a beckon from "Alice" to "Well" at (10.125, 20) sized 30 by 40

  @BECKON-6b @http
  Scenario: The beckoning member's own connections receive nothing
    Given a chamber with Alice and Bob connected
    And Alice opens a second connection
    When Alice beckons to the point (40, 30)
    Then Bob receives a beckon from "Alice" to the point (40, 30)
    And Alice receives no beckon

  @BECKON-10b @http
  Scenario: The beckon event carries no notice text
    Given a chamber with Alice and Bob connected
    When Alice beckons to the point (40, 30)
    Then Bob's beckon event carries exactly the fields "client_id, name, target"

  @BECKON-5b @http
  Scenario: A beckon at an unknown id is relayed
    Given a chamber with Alice and Bob connected
    When Alice beckons to "Ghost" at (10, 20) sized 30 by 40
    Then the beckon is accepted
    And Bob receives a beckon from "Alice" to "Ghost" at (10, 20) sized 30 by 40

  @API-11 @API-4 @http
  Scenario Outline: A malformed signal is refused
    Given a chamber with Alice and Bob connected
    When Alice sends the signal body <body>
    Then the request is rejected with status 400 and code "invalid_payload"
    And Bob receives no beckon

    Examples:
      | flaw           | body                                                                  |
      | missing type   | {"target": {"x": 1, "y": 2, "w": 0, "h": 0}}                          |
      | unknown type   | {"type": "wave", "target": {"x": 1, "y": 2, "w": 0, "h": 0}}          |
      | number type    | {"type": 1, "target": {"x": 1, "y": 2, "w": 0, "h": 0}}               |
      | missing target | {"type": "beckon"}                                                    |
      | extra key      | {"type": "beckon", "target": {"x": 1, "y": 2, "w": 0, "h": 0}, "z": 1} |
      | array body     | [{"type": "beckon", "target": {"x": 1, "y": 2, "w": 0, "h": 0}}]      |
      | string body    | "beckon"                                                              |

  @BECKON-5 @API-4 @http
  Scenario Outline: A malformed beckon target is refused
    Given a chamber with Alice and Bob connected
    When Alice sends the beckon target <target>
    Then the request is rejected with status 400 and code "invalid_payload"
    And Bob receives no beckon

    Examples:
      | flaw                 | target                                                                          |
      | missing key          | {"x": 1, "y": 2, "w": 0}                                                        |
      | extra key            | {"x": 1, "y": 2, "w": 0, "h": 0, "z": 1}                                        |
      | string coordinate    | {"x": "1", "y": 2, "w": 0, "h": 0}                                              |
      | huge coordinate      | {"x": 1e999, "y": 2, "w": 0, "h": 0}                                            |
      | negative width       | {"id": "0f8fad5b-d9cb-469f-a165-70867728950e", "x": 1, "y": 2, "w": -1, "h": 3} |
      | empty id             | {"id": "", "x": 1, "y": 2, "w": 1, "h": 1}                                      |
      | number id            | {"id": 5, "x": 1, "y": 2, "w": 1, "h": 1}                                       |
      | short id             | {"id": "a", "x": 1, "y": 2, "w": 1, "h": 1}                                     |
      | uppercase id         | {"id": "0F8FAD5B-D9CB-469F-A165-70867728950E", "x": 1, "y": 2, "w": 1, "h": 1}  |
      | sized point          | {"x": 1, "y": 2, "w": 4, "h": 0}                                                |
      | target not an object | 5                                                                               |

  @BECKON-8b @http
  Scenario: A beckon without an open event stream is refused
    Given a chamber with Bob connected
    When Alice joins the chamber
    And Alice beckons to the point (40, 30)
    Then the request is rejected with status 409 and code "not_connected"
    And Bob receives no beckon

  @CHAM-6 @API-3 @http
  Scenario: A signal without a session is refused
    Given a chamber joined by Alice
    And Alice's session cookie is missing
    When Alice requests the signals route
    Then the request is rejected with status 401 and code "invalid_session"

  @BECKON-6c @http
  Scenario: A beckon takes no seq
    Given a chamber with Alice and Bob connected
    When Alice beckons to the point (40, 30)
    And Alice adds a note "Scrap" at (1, 2)
    Then the response carries seq 1
    And Bob's beckon event carries no event id

  @BECKON-7 @http
  Scenario: A member who connects later receives no beckon
    Given a chamber with Alice and Bob connected
    When Alice beckons to the point (40, 30)
    And Carol joins the chamber
    And Carol connects
    Then Bob receives a beckon from "Alice" to the point (40, 30)
    And Carol's snapshot mentions no beckon
    And Carol receives no beckon

  @BECKON-1 @BECKON-9 @ui
  Scenario: Another member sees a beckon on an object
    Given a board open for Alice
    And a board open for Bob in the same chamber
    And a point POI "Well" at (150, 100) labelled "Well"
    When Alice clicks "Well" with the beckon tool
    Then Bob's board lights "Well"
    And Bob sees a beckon notice reading "Alice beckons to the Well"

  @BECKON-1 @BECKON-10 @ui
  Scenario: A click on empty board beckons a spot
    Given a board open for Alice
    And a board open for Bob in the same chamber
    When Alice clicks (250, 60) with the beckon tool
    Then Bob's board lights a spot at (250, 60)
    And Bob sees a beckon notice reading "Alice beckons to a spot"

  @BECKON-1 @FRAME-11b @ui
  Scenario: Beckoning a frame's empty interior beckons the frame
    Given a board open for Alice
    And a board open for Bob in the same chamber
    And a frame "Keep" at (20, 20) sized 200 by 140 labelled "Lower Abbey"
    When Alice clicks (60, 120) with the beckon tool
    Then Bob's board lights "Keep"
    And Bob sees a beckon notice reading "Alice beckons to the Lower Abbey"

  @BECKON-1b @ui
  Scenario: A click inside a room beckons the room
    Given a board open for Alice
    And a board open for Bob in the same chamber
    And a rect room "Hall" at (100, 40) sized 100 by 80 labelled "Hall"
    When Alice clicks (120, 60) with the beckon tool
    Then Bob's board lights "Hall"
    And Bob sees a beckon notice reading "Alice beckons to the Hall"

  @BECKON-1 @ui
  Scenario: A click on a line beckons the line
    Given a board open for Alice
    And a board open for Bob in the same chamber
    And a straight line "Rope" from (40, 120) to (200, 120) labelled "Passage"
    When Alice clicks "Rope" with the beckon tool
    Then Bob's board lights "Rope"
    And Bob sees a beckon notice reading "Alice beckons to the Passage"

  @BECKON-2 @ui
  Scenario: A beckon at an object in a room sends its world box
    Given a board open for Alice in a new chamber
    And a rect room "Hall" at (100, 40) sized 100 by 80
    And a note "Cell" at (10, 10) sized 20 by 20 inside "Hall"
    When Alice clicks "Cell" with the beckon tool
    Then Alice sent a beckon to "Cell" at (110, 50) sized 20 by 20

  @BECKON-2 @ui
  Scenario: A beckon at a line sends the box of its drawn path
    Given a board open for Alice in a new chamber
    And a rect room "Hall" at (100, 40) sized 100 by 80
    And a straight line "Rope" from (10, 20) to (60, 50) inside "Hall"
    When Alice clicks "Rope" with the beckon tool
    Then Alice sent a beckon to "Rope" at (110, 60) sized 50 by 30

  @BECKON-3 @ui
  Scenario: Beckoning leaves the selection and the view unchanged
    Given a board open for Alice in a new chamber
    And a note "A" at (20, 20) sized 20 by 20
    And a point POI "Well" at (150, 100)
    And Alice selected "A"
    And Alice noted the view
    When Alice clicks "Well" with the beckon tool
    Then the selection is still "A"
    And Alice's view is the noted view

  @BECKON-4 @ui
  Scenario: A beckon returns to the select tool
    Given a board open for Alice in a new chamber
    And a point POI "Well" at (150, 100)
    When Alice clicks "Well" with the beckon tool
    Then the select tool is active

  @BECKON-4 @UI-24j @ui
  Scenario: Shift keeps the beckon tool
    Given a board open for Alice in a new chamber
    And a point POI "Well" at (150, 100)
    When Alice shift-clicks "Well" with the beckon tool
    Then the beckon tool is active

  @BECKON-4b @ui
  Scenario: A drag with the beckon tool beckons nothing
    Given a board open for Alice in a new chamber
    When Alice clicks (150, 60) with the beckon tool, moving (20, 0) screen pixels before the release
    Then Alice sent no beckon during the gesture

  @BECKON-7 @ui
  Scenario: A beckon adds no undo step
    Given a board open for Alice in a new chamber
    And a point POI "Well" at (150, 100)
    When Alice clicks "Well" with the beckon tool
    Then Alice sent a beckon during the gesture
    And Alice's undo depth is 0

  @BECKON-9b @ui
  Scenario: The beckoning member's board lights the target before the answer
    Given a board open for Alice in a new chamber
    And a point POI "Well" at (150, 100)
    And Alice's beckons are answered after 3000 ms
    When Alice clicks "Well" with the beckon tool
    Then Alice's board lights "Well" before the beckon is answered

  @BECKON-9c @ui
  Scenario: The beckoning member sees a plain confirmation
    Given a board open for Alice in a new chamber
    And a point POI "Well" at (150, 100) labelled "Well"
    When Alice clicks "Well" with the beckon tool
    Then Alice sees a beckon confirmation reading "You beckon to the Well"
    And Alice's beckon confirmation cannot be activated

  @BECKON-9d @ui
  Scenario: A refused beckon shows no confirmation
    Given a board open for Alice in a new chamber
    And a point POI "Well" at (150, 100)
    And the server will refuse Alice's next beckon
    When Alice clicks "Well" with the beckon tool
    Then Alice sees a notice saying "Beckon failed."
    And Alice sees no beckon confirmation

  @BECKON-10 @ui
  Scenario Outline: A beckon names its target
    Given a board open for Alice
    And a board open for Bob in the same chamber
    And <target>
    When Alice clicks "Target" with the beckon tool
    Then Bob sees a beckon notice reading "Alice beckons to <subject>"

    Examples:
      | target                                                                       | subject          |
      | a rect room "Target" at (100, 40) sized 60 by 60 labelled "Well"             | the Well         |
      | a rect room "Target" at (100, 40) sized 60 by 60 labelled "  Well  "         | the Well         |
      | a rect room "Target" at (100, 40) sized 60 by 60 labelled "The Drowned Hall" | The Drowned Hall |
      | a rect room "Target" at (100, 40) sized 60 by 60 labelled "the cellar"       | the cellar       |
      | a rect room "Target" at (100, 40) sized 60 by 60                             | the room         |
      | a POI "Target" at (100, 40) sized 20 by 20                                   | the POI          |
      | a straight line "Target" from (40, 120) to (200, 120)                        | the line         |
      | a note "Target" at (100, 40) sized 40 by 40                                  | the note         |

  @BECKON-10 @ui
  Scenario: A beckon names an unlabelled image by its kind
    Given a board open for Alice
    And a board open for Bob in the same chamber
    And Alice uploaded a 4 by 4 PNG
    And an image "Target" referencing that upload at (100, 40) sized 40 by 40
    When Alice clicks "Target" with the beckon tool
    Then Bob sees a beckon notice reading "Alice beckons to the image"

  @BECKON-10 @UI-93c @ui
  Scenario: A beckon uses the first readable label line
    Given a board open for Alice
    And a board open for Bob in the same chamber
    And a rect room "Target" at (100, 40) sized 60 by 60
    And "Target" is labelled with:
      """
      ---

      ## The Vestry
      ---
      locked
      """
    When Alice clicks "Target" with the beckon tool
    Then Bob sees a beckon notice reading "Alice beckons to The Vestry"

  @BECKON-10 @UI-93c @ui
  Scenario: A beckon treats a label with no readable line as unlabelled
    Given a board open for Alice
    And a board open for Bob in the same chamber
    And a rect room "Target" at (100, 40) sized 60 by 60
    And "Target" is labelled with:
      """
      ---

      ----
      """
    When Alice clicks "Target" with the beckon tool
    Then Bob sees a beckon notice reading "Alice beckons to the room"

  @BECKON-10c @ui
  Scenario: A beckon at an object missing from the board is a spot
    Given a chamber with Alice connected
    And a board open for Bob in the same chamber
    When Alice beckons to "Ghost" at (100, 100) sized 40 by 20
    Then Bob sees a beckon notice reading "Alice beckons to a spot"
    And Bob's board lights a spot at (120, 110)

  @BECKON-11 @ui
  Scenario: Clicking a beckon notice pans to the target at the same zoom
    Given a chamber with Alice connected
    And a board open for Bob in the same chamber
    And Bob zoomed the view
    When Alice beckons to "Ghost" at (380, 290) sized 40 by 20
    And Bob clicks the beckon notice reading "Alice beckons to a spot"
    Then Bob's view centres on (400, 300) at the same zoom

  @BECKON-11b @ui
  Scenario: Clicking a beckon notice dismisses only that notice
    Given a chamber with Alice connected
    And a board open for Bob in the same chamber
    And a POI "Well" at (100, 40) sized 20 by 20 labelled "Well"
    And a POI "Gate" at (200, 40) sized 20 by 20 labelled "Gate"
    When Alice beckons to "Well"
    And Alice beckons to "Gate"
    And Bob clicks the beckon notice reading "Alice beckons to the Well"
    Then Bob sees no beckon notice reading "Alice beckons to the Well"
    And Bob sees a beckon notice reading "Alice beckons to the Gate"
    And Bob's board lights "Well" and "Gate"

  @BECKON-12b @ui
  Scenario: Beckons close together keep separate notices and lights
    Given a chamber with Alice connected
    And a board open for Bob in the same chamber
    And a POI "Well" at (100, 40) sized 20 by 20 labelled "Well"
    And a POI "Gate" at (200, 40) sized 20 by 20 labelled "Gate"
    When Alice beckons to "Well"
    And Alice beckons to "Gate"
    Then Bob sees a beckon notice reading "Alice beckons to the Well"
    And Bob sees a beckon notice reading "Alice beckons to the Gate"
    And Bob's board lights "Well" and "Gate"

  @BECKON-12 @slow @ui
  Scenario: A beckon's light and notice go after six seconds
    Given a chamber with Alice connected
    And a board open for Bob in the same chamber
    And a POI "Well" at (100, 40) sized 20 by 20 labelled "Well"
    When Alice beckons to "Well"
    And 5 seconds pass
    Then Bob's board lights "Well"
    And Bob sees a beckon notice reading "Alice beckons to the Well"
    When 2 seconds pass
    Then Bob's board lights nothing
    And Bob sees no beckon notice reading "Alice beckons to the Well"

  @BECKON-13 @ui
  Scenario: Beckon notices follow arrival order in the playful stream
    Given a chamber with Alice connected
    And a board open for Bob in the same chamber
    When Carol joins the chamber
    And Carol connects
    And Alice beckons to the point (40, 30)
    Then Bob's playful notices are a join notice then a beckon notice

  @BECKON-14 @ui
  Scenario: A beckon is sent while edits are paused
    Given a board open for Alice in a new chamber
    And Alice's connection was lost
    When Alice clicks (150, 60) with the beckon tool
    Then Alice sent a beckon during the gesture
    And Alice sees no notice saying "Edits are paused until the connection returns."
