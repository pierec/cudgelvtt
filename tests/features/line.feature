@corr
Feature: Corridor anchoring
  Corridor endpoints can attach to room walls and follow those rooms.

  Rule: Server behavior

    Background:
      Given a chamber with Alice and Bob connected
      And a rect room "Hall" at (100, 100) sized 40 by 20

    @CORR-1 @OPS-10k @http
    Scenario: A corridor cannot have a parent
      When Alice adds a corridor "Tunnel" with parent "Hall"
      Then the op is rejected with status 422 and code "corridor_cannot_have_parent"

    @CORR-3 @http
    Scenario: The snapshot keeps the attachment reference
      Given a corridor "Tunnel" attached to side "N" of "Hall" at t 0.5
      When Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Tunnel" with its last point referencing "Hall" side "N" at t 0.5

    @CORR-3 @http
    Scenario: A room move leaves the attachment reference untouched
      Given a corridor "Tunnel" attached to side "N" of "Hall" at t 0.5
      When Alice moves "Hall" to (500, 500)
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Tunnel" with its last point referencing "Hall" side "N" at t 0.5

    @CORR-3b @http
    Scenario: A room move sends no corridor op
      Given a corridor "Tunnel" attached to side "N" of "Hall" at t 0.5
      When Alice moves "Hall" to (500, 500)
      Then Bob receives exactly 1 op

    @CORR-4 @http
    Scenario: Deleting a room frees attached endpoints in the stored state
      Given a corridor "Tunnel" anchored at (10, 20) attached to side "N" of "Hall" at t 0.5
      When Alice deletes "Hall"
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Tunnel" with a Free last point at dx 110 and dy 80

    @CORR-4b @http
    Scenario: The delete event carries the corridor conversion
      Given a corridor "Tunnel" anchored at (10, 20) attached to side "N" of "Hall" at t 0.5
      When Alice deletes "Hall"
      Then Bob's delete event for "Hall" has an effect on "Tunnel" whose last point is Free at dx 110 and dy 80

    @CORR-6 @OPS-10p @http
    Scenario: A middle point cannot attach
      When Alice adds a corridor "Tunnel" with an attached middle point
      Then the op is rejected with status 422 and code "invalid_corridor"

    @CORR-4 @mapping @http
    Scenario: Deleting a room frees door-attached endpoints
      Given a rect room "Gatehouse" at (300, 100) sized 40 by 20 with a north door at t 0.5
      And a corridor "Tunnel" anchored at (10, 20) attached to door 1 of "Gatehouse"
      When Alice deletes "Gatehouse"
      Then Bob's delete event for "Gatehouse" has an effect on "Tunnel" whose last point is Free at dx 310 and dy 80

    @CORR-8 @mapping @http
    Scenario: Removing a door moves its corridor ends onto the wall
      Given a rect room "Gatehouse" at (300, 100) sized 40 by 20 with a north door at t 0.5
      And a corridor "Tunnel" attached to door 1 of "Gatehouse"
      When Alice removes door 1 of "Gatehouse"
      And Carol joins the chamber
      And Carol connects
      Then Carol's snapshot has "Tunnel" with its last point referencing "Gatehouse" side "N" at t 0.5

    @CORR-8 @mapping @http
    Scenario: A door kept by an update keeps its corridor ends
      Given a rect room "Gatehouse" at (300, 100) sized 40 by 20 with a north door at t 0.5
      And a corridor "Tunnel" attached to door 1 of "Gatehouse"
      When Alice replaces the doors of "Gatehouse" with:
        | side | t   | n |
        | N    | 0.2 | 1 |
      Then Bob's op event has empty effects

    @CORR-8b @SYNC-3 @mapping @http
    Scenario: The update event carries the door conversion
      Given a rect room "Gatehouse" at (300, 100) sized 40 by 20 with a north door at t 0.5
      And a corridor "Tunnel" attached to door 1 of "Gatehouse"
      When Alice removes door 1 of "Gatehouse"
      Then Bob's update event for "Gatehouse" has an effect on "Tunnel" whose last point references "Gatehouse" side "N" at t 0.5

  Rule: Client behavior

    Background:
      Given a board open for Alice in a new chamber
      And a rect room "Hall" at (100, 100) sized 40 by 20

    @CORR-2 @CORR-3b @ui
    Scenario: An attached endpoint follows a moved room
      Given a corridor "Tunnel" attached to side "N" of "Hall" at t 0.5
      When another member moves "Hall" to (300, 300)
      Then Alice's render list places the endpoint at world (320, 300)

    @CORR-3b @ui
    Scenario: An attached endpoint follows a resized room
      Given a corridor "Tunnel" attached to side "E" of "Hall" at t 0.5
      When another member resizes "Hall" to 80 by 20
      Then Alice's render list places the endpoint at world (180, 110)

    @CORR-4b @ui
    Scenario: The client applies the corridor conversion
      Given a corridor "Tunnel" anchored at (10, 20) attached to side "N" of "Hall" at t 0.5
      When another member deletes "Hall"
      Then Alice's render list places the endpoint at world (120, 100)

    @CORR-5 @ui
    Scenario: Releasing an endpoint near a wall attaches it
      Given a corridor "Tunnel" with a free last point at (300, 300)
      When Alice drags that endpoint to (122, 98)
      Then the last point of "Tunnel" references "Hall" side "N" in Alice's model

    @CORR-5d @ui
    Scenario: An attaching endpoint ignores grid snapping
      Given a corridor "Tunnel" with a free last point at (300, 300)
      When Alice drags that endpoint to (122, 98)
      Then the last point of "Tunnel" has t 0.55 in Alice's model

    @CORR-5 @ui
    Scenario: A freshly drawn endpoint attaches
      When Alice clicks points (300, 300) and (122, 98) with the corridor tool
      And Alice finishes the corridor with the Esc key
      Then the last point of the new corridor references "Hall" side "N" in Alice's model

    @CORR-5b @ui
    Scenario: An endpoint within one grid period attaches
      Given a corridor "Tunnel" with a free last point at (300, 300)
      When Alice drags that endpoint to (122, 92)
      Then the last point of "Tunnel" references "Hall" side "N" in Alice's model

    @CORR-5b @ui
    Scenario: An endpoint beyond one grid period stays free
      Given a corridor "Tunnel" with a free last point at (300, 300)
      When Alice drags that endpoint to (122, 88)
      Then the last point of "Tunnel" is Free in Alice's model

    @CORR-5b @ui
    Scenario: Snap distance scales with the grid
      Given the grid period is 25
      And a corridor "Tunnel" with a free last point at (300, 300)
      When Alice drags that endpoint to (122, 80)
      Then the last point of "Tunnel" references "Hall" side "N" in Alice's model

    @CORR-5c @ui
    Scenario: Dragging an attached endpoint away detaches it
      Given a corridor "Tunnel" attached to side "N" of "Hall" at t 0.5
      When Alice drags that endpoint to (400, 400)
      Then the last point of "Tunnel" is Free in Alice's model
      And Alice's render list places the endpoint at world (400, 400)

    @CORR-7 @mapping @ui
    Scenario: Releasing an endpoint near a door attaches it to the door
      Given a rect room "Gatehouse" at (300, 100) sized 40 by 20 with a north door at t 0.5
      And a corridor "Tunnel" with a free last point at (500, 500)
      When Alice drags that endpoint to (324, 96)
      Then the last point of "Tunnel" references door 1 of "Gatehouse" in Alice's model

    @CORR-7 @mapping @ui
    Scenario: An endpoint beyond a door's reach attaches to the wall
      Given a rect room "Gatehouse" at (300, 100) sized 40 by 20 with a north door at t 0.5
      And a corridor "Tunnel" with a free last point at (500, 500)
      When Alice drags that endpoint to (334, 98)
      Then the last point of "Tunnel" references "Gatehouse" side "N" in Alice's model

    @CORR-7b @mapping @ui
    Scenario: A door-attached endpoint follows its door
      Given a rect room "Gatehouse" at (300, 100) sized 40 by 20 with a north door at t 0.5
      And a corridor "Tunnel" attached to door 1 of "Gatehouse"
      When another member replaces the doors of "Gatehouse" with:
        | side | t   | n |
        | N    | 0.2 | 1 |
      Then Alice's render list places the endpoint at world (308, 100)

    @CORR-8b @mapping @ui
    Scenario: The client applies the door conversion
      Given a rect room "Gatehouse" at (300, 100) sized 40 by 20 with a north door at t 0.5
      And a corridor "Tunnel" attached to door 1 of "Gatehouse"
      When another member removes door 1 of "Gatehouse"
      Then the last point of "Tunnel" references "Gatehouse" side "N" in Alice's model
