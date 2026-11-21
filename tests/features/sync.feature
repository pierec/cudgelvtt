@sync
Feature: Synchronization
  Every member converges on the same board through one ordered event stream.

  @SYNC-1 @http
  Scenario: The event stream is served as SSE
    Given a chamber joined by Alice
    When Alice connects
    Then the stream has content type "text/event-stream"

  @SYNC-1 @http
  Scenario: One POST submits one op
    Given a chamber with Alice connected
    When Alice adds a note "Scrap" at (1, 2)
    Then the response is status 200 with a numeric seq

  @SYNC-2 @http
  Scenario: The first event is a snapshot
    Given a chamber joined by Alice
    When Alice connects
    Then Alice's first event is a snapshot with fields "client_id, meta, seq, objects, peers"

  @SYNC-2 @http
  Scenario: An empty chamber snapshots at seq 0
    Given a chamber joined by Alice
    When Alice connects
    Then Alice's snapshot has seq 0
    And Alice's snapshot has 0 objects

  @SYNC-2 @http
  Scenario: The snapshot lists the connecting client
    Given a chamber joined by Alice
    When Alice connects
    Then Alice's snapshot lists "Alice" as a peer

  @SYNC-2b @http @slow
  Scenario: Ops racing a connect appear exactly once
    Given a chamber joined by Alice
    When Alice submits 200 notes while Bob connects
    Then every note appears exactly once across Bob's snapshot and later events

  @SYNC-3 @http
  Scenario: Op events carry their seq as the SSE id
    Given a chamber with Alice and Bob connected
    When Alice adds a note "Scrap" at (1, 2)
    Then Bob's op event has an SSE id equal to its seq

  @SYNC-3 @http
  Scenario: Op events arrive in order without gaps
    Given a chamber with Alice and Bob connected
    When Alice adds 20 notes
    Then Bob receives seqs 1 through 20 in order

  @SYNC-3 @http
  Scenario: An ordinary op event has empty arrays
    Given a chamber with Alice and Bob connected
    When Alice adds a note "Scrap" at (1, 2)
    Then Bob's op event has fields "seq, client_id, op, effects, deleted"
    And Bob's op event has empty effects
    And Bob's op event has empty deleted

  @SYNC-3 @mapping @http
  Scenario: Moving an object with attached lines carries no effects
    Given a chamber with Alice and Bob connected
    And a rect room "Hall" at (100, 100) sized 40 by 20
    And a line "Rope" from (10, 20) to "Hall"
    When Alice moves "Hall" to (500, 500)
    Then Bob's op event has empty effects

  @SYNC-3 @mapping @http
  Scenario: Deleting an object with nothing attached carries no effects
    Given a chamber with Alice and Bob connected
    And a note "Scrap" at (1, 2)
    When Alice deletes "Scrap"
    Then Bob's op event has empty effects

  @SYNC-5 @http @slow
  Scenario: Keepalive comments arrive at the configured interval
    Given a server configured with:
      | keepalive_seconds | 0.2 |
    And a chamber with Alice connected
    When 1 second passes
    Then Alice's stream has received at least 3 comment lines

  @SYNC-6 @http
  Scenario: A reconnect receives a fresh snapshot
    Given a chamber with Alice connected
    And a note "Scrap" at (1, 2)
    When Alice reconnects
    Then Alice's snapshot has "Scrap" at (1, 2)

  @SYNC-6 @http
  Scenario: Last-Event-ID is ignored
    Given a chamber with Alice connected
    And a note "Scrap" at (1, 2)
    When Alice reconnects with Last-Event-ID 1
    Then Alice's first event is a snapshot with fields "client_id, meta, seq, objects, peers"
    And Alice's snapshot has "Scrap" at (1, 2)

  @SYNC-6b @http
  Scenario: A reconnect keeps the client id
    Given a chamber with Alice connected
    When Alice reconnects
    Then Alice's snapshot has the client id from the first connection

  @SYNC-7 @ui
  Scenario: A pending op leaves the model unchanged until its echo
    Given a board open for Alice with the event stream paused
    When Alice places a note "Scrap"
    Then Alice's model does not contain "Scrap"

  @SYNC-7 @ui
  Scenario: The echo applies the op
    Given a board open for Alice with the event stream paused
    When Alice places a note "Scrap"
    And the event stream resumes
    Then Alice's model contains "Scrap"

  @SYNC-7 @ui
  Scenario: A board settles its own ops after another tab of its browser rejoins
    Given a board open for Alice
    And Alice joins the chamber again in a second tab of the same browser
    When Alice places a note "Scrap"
    And another member deletes "Scrap"
    Then Alice's board no longer shows "Scrap"

  @SYNC-7b @ui
  Scenario: A gesture shows a local preview
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    When Alice holds "Scrap" at (150, 120) without releasing
    Then Alice's render list shows "Scrap" at (150, 120)
    And "Scrap" is at (40, 40) in Alice's model

  @SYNC-7b @ui
  Scenario: A rejected gesture discards its preview
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And the server will reject Alice's next op
    When Alice drags "Scrap" to (150, 120)
    Then Alice's render list shows "Scrap" at (40, 40)

  @SYNC-8 @ui
  Scenario: A drag emits one op on release
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    When Alice drags "Scrap" to (150, 120) through 10 intermediate positions
    Then Alice sent exactly 1 op during the gesture

  @SYNC-8 @SYNC-12 @ui
  Scenario: A group drag emits one op on release
    Given a board open for Alice
    And a note "A" at (40, 40)
    And a note "B" at (150, 40)
    And Alice selected "A, B"
    When Alice drags "A" to (100, 120) through 10 intermediate positions
    Then Alice sent exactly 1 op during the gesture
    And Alice's last op sent is a batch of 2 updates

  @SYNC-8b @ui
  Scenario: A release in place emits no op
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    When Alice presses "Scrap" and releases it without moving
    Then Alice sent no op during the gesture

  @SYNC-9 @http @slow
  Scenario: A stalled subscriber is disconnected
    Given a server configured with:
      | sse_write_timeout_seconds | 0.5 |
    And a chamber with Alice and Bob connected
    When Bob stops reading the stream
    And Alice adds 400 large notes
    Then Alice receives a presence "leave" naming "Bob" within 2 seconds

  @SYNC-9 @http @slow
  Scenario: A stalled subscriber does not delay the others
    Given a server configured with:
      | sse_write_timeout_seconds | 0.5 |
    And a chamber with Alice, Bob, and Carol connected
    When Bob stops reading the stream
    And Alice adds 400 large notes
    Then Carol receives all 400 notes

  @SYNC-9b @http @slow
  Scenario: A dropped subscriber catches up on reconnect
    Given a server configured with:
      | sse_write_timeout_seconds | 0.5 |
    And a chamber with Alice and Bob connected
    And Bob was dropped for stalling
    When Bob reconnects
    Then Bob's snapshot contains every note Alice added

  @SYNC-10 @ui
  Scenario: A client sends ops one at a time
    Given a board open for Alice containing 3 notes
    And the server delays op responses by 200 milliseconds
    When Alice deletes the 3 notes one by one
    Then Alice never has more than 1 op request in flight

  @SYNC-11 @http
  Scenario: A batch arrives as one op event
    Given a chamber with Alice and Bob connected
    When Alice sends a batch adding a note "A" at (10, 10) and a note "B" at (50, 10)
    Then Bob receives exactly 1 op
    And Bob's op event holds the adds of "A" and "B"

  @SYNC-11 @http
  Scenario: A batch event omits skipped ops
    Given a chamber with Alice and Bob connected
    And a note "Scrap" at (1, 2)
    When Alice sends a batch moving "Scrap" to (30, 40) and deleting an unknown id
    Then Bob's op event holds only an update of "Scrap"

  @SYNC-11b @ROOM-6d @http
  Scenario: A delete in a batch names its deleted children
    Given a chamber with Alice and Bob connected
    And a rect room "Hall" at (100, 100) sized 40 by 20
    And a note "Scrap" at (5, 6) inside "Hall"
    And a note "Stool" at (300, 300)
    When Alice sends a batch deleting "Hall" and "Stool"
    Then the delete of "Hall" in Bob's op event deletes "Scrap"
    And Bob's op event has empty effects

  @SYNC-3b @http
  Scenario: A batch event carries the assigned z of each add
    Given a chamber with Alice and Bob connected
    And a note "Scrap" at (1, 2) with z 5
    When Alice sends a batch adding notes "A" and "B" without a z
    Then Bob's op event gives "A" z 6 and "B" z 7
