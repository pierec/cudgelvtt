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

  @SYNC-3c @http
  Scenario: A revert's event lists what it put back
    Given a chamber with Alice and Bob connected
    And a POI "Gate" at (150, 120) sized 10 by 10
    And a line "Rope" from (200, 160) to "Gate" with a 5000-character label
    And Alice deleted "Gate"
    When Alice reverts her last op
    Then Bob's op event carries the revert Alice sent
    And Bob's op event re-adds "Gate" as it was
    And Bob's op event gives "Rope" back its ends alone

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
      | sse_write_timeout_seconds  | 0.5      |
      | quotas.chamber_state_bytes | 33554432 |
    And a chamber with Alice and Bob connected
    When Bob stops reading the stream
    And Alice adds 400 large notes
    Then Alice receives a presence "leave" naming "Bob" within 2 seconds

  @SYNC-9 @http @slow
  Scenario: A stalled subscriber does not delay the others
    Given a server configured with:
      | sse_write_timeout_seconds  | 0.5      |
      | quotas.chamber_state_bytes | 33554432 |
    And a chamber with Alice, Bob, and Carol connected
    When Bob stops reading the stream
    And Alice adds 400 large notes
    Then Carol receives all 400 notes

  @SYNC-9b @http @slow
  Scenario: A dropped subscriber catches up on reconnect
    Given a server configured with:
      | sse_write_timeout_seconds  | 0.5      |
      | quotas.chamber_state_bytes | 33554432 |
    And a chamber with Alice and Bob connected
    And Bob was dropped for stalling
    When Bob reconnects
    Then Bob's snapshot contains every note Alice added

  @SYNC-9c @http @slow
  Scenario: A delete whose event would exceed a mebibyte is refused
    Given a server configured with:
      | quotas.objects_per_chamber | 20000 |
    And a chamber with Alice and Bob connected
    And a note "Hub" at (0, 0)
    And 15000 lines attached to "Hub"
    When Alice tries to delete "Hub"
    Then the op is rejected with status 422 and code "event_too_large"
    And Bob receives exactly 0 ops

  @SYNC-9d @http
  Scenario: A revert larger than a mebibyte arrives as one event
    Given a chamber with Alice and Bob connected
    And 12 notes with 100000 characters of text each
    And Alice deleted the notes in a batch
    When Alice reverts her last op
    Then Bob receives exactly 1 op
    And Bob's op event adds every note back

  @SYNC-9e @http @slow
  Scenario: A reader still receiving a large revert stays connected
    Given a chamber with Alice and Bob connected
    And 24 notes with 250000 characters of text each
    And Alice deleted the notes in a batch
    And Bob paused reading the stream
    When Alice reverts her last op
    And Alice adds a note "Late" at (1, 2)
    And Bob resumes reading the stream
    Then Bob's op event adds every note back
    And Bob receives "Late" at (1, 2)
    And Bob is still connected

  @SYNC-9f @http @slow
  Scenario: A second large revert drops a reader still receiving the first
    Given a chamber with Alice and Bob connected
    And 48 notes with 250000 characters of text each
    And Alice deleted the notes in 2 batches
    And Bob stopped reading the stream
    When Alice reverts her last 2 ops
    Then Alice receives a presence "leave" naming "Bob" within 2 seconds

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

  @SYNC-13 @ui
  Scenario: An op lost on its way to the server lands after a retry
    Given a board open for Alice
    And Alice's next op will be lost before it reaches the server
    When Alice places a note "Scrap"
    Then Alice's model contains "Scrap"

  @SYNC-13 @ui
  Scenario: A retry reuses the op id
    Given a board open for Alice
    And Alice's next op will be lost before it reaches the server
    When Alice places a note "Scrap"
    Then Alice sent the op again with the same op id

  @SYNC-13b @ui
  Scenario: A gateway error without an error code is retried
    Given a board open for Alice
    And Alice's next op will be answered with status 503 and no error code
    When Alice places a note "Scrap"
    Then Alice's model contains "Scrap"

  @SYNC-13b @ui
  Scenario: A gateway error with an error code is refused
    Given a board open for Alice
    And Alice's next op will be answered with status 503 and the code "busy"
    When Alice places a note "Scrap"
    Then Alice's model does not contain "Scrap"
    And Alice has 1 notice

  @SYNC-13c @ui
  Scenario: Only the retry carries the op's age
    Given a board open for Alice
    And Alice's next op will be lost before it reaches the server
    When Alice places a note "Scrap"
    Then only Alice's retry carries an age

  @SYNC-13d @ui
  Scenario: An op whose reply was lost is applied once
    Given a board open for Alice with the event stream paused
    And the reply to Alice's next op will be lost
    When Alice places a note "Scrap"
    And the event stream resumes
    Then Alice sent the op again with the same op id
    And Alice has no notices
    And Alice's model contains "Scrap"

  @SYNC-13e @ui
  Scenario: An unanswered drag keeps its preview
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And Alice's op requests fail
    When Alice drags "Scrap" to (150, 120)
    Then Alice's render list keeps showing "Scrap" at (150, 120)
    And "Scrap" is at (40, 40) in Alice's model

  @SYNC-13f @ui
  Scenario: A refused retry discards its preview
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And Alice's next op will be lost before it reaches the server
    And the server will reject Alice's next op
    When Alice drags "Scrap" to (150, 120)
    Then Alice's render list shows "Scrap" at (40, 40)
    And Alice has 1 notice

  @SYNC-13g @ui
  Scenario: A stale retry says the change was not confirmed
    Given a board open for Alice
    And Alice's next op will be lost before it reaches the server
    And the server will reject Alice's next op with "stale_op"
    When Alice places a note "Scrap"
    Then Alice sees a notice saying "not confirmed in time"

  @SYNC-14 @UNDO-1 @ui
  Scenario: One lost op keeps the undo history
    Given a board open for Alice
    And Alice placed a note "A"
    And Alice's next op will be lost before it reaches the server
    When Alice places a note "B"
    Then Alice's undo depth is 2

  @SYNC-14b @ui
  Scenario: Two lost ops in a row resync the board
    Given a board open for Alice
    And Alice's next 2 ops will be lost before they reach the server
    When Alice places a note "Scrap"
    Then Alice's board resyncs after the second lost op

  @SYNC-14c @ui @slow
  Scenario: A reopened stream resends the waiting op at once
    Given a board open for Alice
    And Alice's op requests fail
    When Alice places a note "Scrap"
    And 4 seconds pass
    And Alice's connection is lost
    And the connection returns
    Then Alice resends the op within 1 second of the connection returning

  @SYNC-14d @ui
  Scenario: A lost upload shows a notice without a resync
    Given a board open for Alice
    And Alice's next upload will be lost
    When Alice drops a 40 by 30 image on the canvas
    Then Alice has 1 notice
    And Alice's board did not resync

  @SYNC-15 @ui
  Scenario: Placing a note while disconnected is refused
    Given a board open for Alice
    And Alice's connection was lost
    When Alice tries to place a note
    Then Alice sent no op during the gesture
    And Alice sees a notice saying "Edits are paused until the connection returns."

  @SYNC-15 @ui
  Scenario: Placing a note while resyncing is refused
    Given a board open for Alice
    And Alice's connection was lost
    And the connection returned with the snapshot delayed
    When Alice tries to place a note
    Then Alice sent no op during the gesture
    And Alice sees a notice saying "Edits are paused until the connection returns."

  @SYNC-15 @ui
  Scenario: Pasting while disconnected is refused
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And Alice selected "Scrap"
    And Alice pressed Ctrl+C
    And Alice's connection was lost
    When Alice presses Ctrl+V with the pointer at (150, 100)
    Then Alice sent no op during the gesture
    And Alice sees a notice saying "Edits are paused until the connection returns."

  @SYNC-15 @UNDO-13 @ui
  Scenario: Undo while disconnected is refused
    Given a board open for Alice
    And Alice placed a note "Scrap"
    And Alice's connection was lost
    When Alice tries to undo
    Then Alice sent no op during the gesture
    And Alice's undo depth is 1

  @SYNC-15 @UNDO-19 @ui
  Scenario: Undo while disconnected during an unanswered edit shows the paused notice
    Given a board open for Alice
    And Alice placed a note "A"
    And Alice's op requests fail
    And Alice placed a note "B" that was never answered
    And Alice's connection was lost
    When Alice tries to undo
    Then Alice sees a notice saying "Edits are paused until the connection returns."
    And Alice's undo depth is 1

  @SYNC-15 @ui
  Scenario: A popover edit while disconnected is refused
    Given a board open for Alice
    And a rect room "Hall" at (100, 100) sized 40 by 20
    And Alice selected "Hall"
    And Alice's connection was lost
    When Alice types width 60 in the popover
    Then Alice sent no op during the gesture
    And Alice sees a notice saying "Edits are paused until the connection returns."

  @SYNC-15 @ui
  Scenario: An image dropped while disconnected is not uploaded
    Given a board open for Alice
    And Alice's connection was lost
    When Alice drops a 40 by 30 image on the canvas
    Then Alice sent no upload
    And Alice sees a notice saying "Edits are paused until the connection returns."

  @SYNC-15b @ui
  Scenario: Edits resume after the resync
    Given a board open for Alice
    And Alice's connection was lost
    When the connection returns
    And Alice places a note "Scrap"
    Then Alice's model contains "Scrap"

  @SYNC-15c @ui
  Scenario: Selecting works while edits are paused
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And Alice's connection was lost
    When Alice clicks "Scrap"
    Then the selection is "Scrap"

  @SYNC-15c @ui
  Scenario: Zooming works while edits are paused
    Given a board open for Alice
    And Alice's connection was lost
    When Alice scrolls the wheel over the canvas
    Then the zoom level changes

  @SYNC-15d @ui
  Scenario: A drag released after the connection drops snaps back
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    When Alice holds "Scrap" at (150, 120) without releasing
    And Alice's connection is lost
    And Alice releases the mouse
    Then Alice's render list shows "Scrap" at (40, 40)
    And Alice sent no op during the gesture

  @SYNC-15e @ui
  Scenario: An edit made while an op is retried is sent after it
    Given a board open for Alice
    And Alice's next op will be lost before it reaches the server
    When Alice places a note "A"
    And Alice places a note "B"
    Then Alice's model contains "A"
    And Alice's model contains "B"
    And Alice has no notices

  @SYNC-15f @ui
  Scenario: Note text committed while disconnected is drawn on the board
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And Alice opened "Scrap" for editing
    And Alice typed "hidden door"
    And Alice's connection was lost
    When Alice presses Esc
    Then Alice sent no op during the gesture
    And Alice's board draws "hidden door" on "Scrap"

  @SYNC-15f @ui
  Scenario: Note text committed while disconnected is saved after the resync
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And Alice opened "Scrap" for editing
    And Alice typed "hidden door"
    And Alice's connection was lost
    And Alice's op requests fail
    When Alice presses Esc
    And the connection returns
    Then "Scrap" has text "hidden door" in Alice's model

  @SYNC-15g @ui
  Scenario: Held note text is dropped when its note is gone
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And Alice opened "Scrap" for editing
    And Alice typed "hidden door"
    And Alice's connection was lost
    When Alice presses Esc
    And another member deletes "Scrap" meanwhile
    And the connection returns
    Then Alice sent no op during the gesture

  @SYNC-15h @ui
  Scenario: A chamber name committed while disconnected keeps its text
    Given a board open for Alice
    And Alice's connection was lost
    When Alice types the chamber name "The Drowned Abbey" in the top bar
    Then Alice sent no op during the gesture
    And the chamber name field shows "The Drowned Abbey"
  @SYNC-16 @SYNC-16b @SYNC-16c @ui
  Scenario: Two unposted moves send one update
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And a note "Blocker" at (250, 20)
    And Alice's op requests are held
    When Alice drags "Blocker" to (260, 30)
    And Alice drags "Scrap" to (100, 100)
    And Alice drags "Scrap" to (150, 120)
    And Alice's held ops go through
    Then Alice sent exactly 2 ops during the gesture
    And Alice's single posted update of "Scrap" carries x and y

  @SYNC-16b @ui
  Scenario: An in-flight edit survives a discard
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And Alice's op requests are held
    When Alice drags "Scrap" to (150, 120)
    And Alice clicks (250, 100) with the POI tool
    And Alice deletes the selection
    And Alice's held ops go through
    Then Alice sent exactly 1 op during the gesture
    And "Scrap" is at (150, 120) in Alice's model

  @SYNC-16c @ui
  Scenario: Two unposted edits send one patch
    Given a board open for Alice containing a note "Scrap" at (40, 40) sized 40 by 40
    And a note "Blocker" at (250, 20)
    And Alice selected "Scrap"
    And Alice's op requests are held
    When Alice drags "Blocker" to (260, 30)
    And Alice drags "Scrap" to (150, 120)
    And Alice selects "Scrap"
    And Alice drags the bottom-right handle of "Scrap" to (190, 150)
    And Alice's held ops go through
    Then Alice sent exactly 2 ops during the gesture
    And Alice's single posted update of "Scrap" carries x and h

  @SYNC-16d @ui
  Scenario: An unposted add and delete send nothing
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And Alice's op requests are held
    When Alice drags "Scrap" to (100, 120)
    And Alice clicks (250, 100) with the POI tool
    And Alice deletes the selection
    And Alice's held ops go through
    Then Alice sent exactly 1 op during the gesture
    And "Scrap" is at (100, 120) in Alice's model

  @SYNC-16d @ui
  Scenario: A cancelled room add drops its children
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And Alice's op requests are held
    When Alice drags "Scrap" to (100, 120)
    And Alice drags a box with the room tool from (180, 40) to (270, 110)
    And Alice clicks (220, 70) with the POI tool
    And Alice clicks (190, 50) with the select tool
    And Alice deletes the selection
    And Alice's held ops go through
    Then Alice sent exactly 1 op during the gesture

  @SYNC-16d @ui
  Scenario: A cancelled frame add drops its children
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And Alice's op requests are held
    When Alice drags "Scrap" to (100, 120)
    And Alice drags a box with the frame tool from (180, 40) to (270, 110)
    And Alice clicks (220, 70) with the POI tool
    And Alice clicks (190, 50) with the select tool
    And Alice deletes the selection
    And Alice's held ops go through
    Then Alice sent exactly 1 op during the gesture

  @SYNC-16f @ui
  Scenario: A peer's edit leaves an unposted move intact
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And a board open for Bob in the same chamber
    And Alice's op requests are held
    When Alice drags "Scrap" to (100, 120)
    And Alice drags "Scrap" to (150, 120)
    And Bob drags "Scrap" to (200, 120)
    And Alice's held ops go through
    Then Alice sent exactly 2 ops during the gesture
    And "Scrap" is at (150, 120) in Alice's model

  @SYNC-16g @SYNC-12 @ui
  Scenario: Two unposted group moves send two batches
    Given a board open for Alice
    And a note "Blocker" at (10, 10)
    And a note "A" at (100, 40)
    And a note "B" at (200, 40)
    And Alice selected "A, B"
    And Alice's op requests are held
    When Alice drags "Blocker" to (20, 20)
    And Alice selects "A, B"
    And Alice drags "A" to (110, 100)
    And Alice drags "A" to (120, 120)
    And Alice's held ops go through
    Then Alice sent exactly 3 ops during the gesture
    And Alice's last 2 ops sent are batches of 2 updates
