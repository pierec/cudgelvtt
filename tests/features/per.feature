@per
Feature: Persistence
  Chamber state survives crashes and restarts, and a data directory is a full backup.

  @PER-1 @http
  Scenario: Each chamber has its own directory
    When Alice joins a new chamber
    Then the data directory contains "chambers/" followed by the chamber id

  @PER-1 @http
  Scenario: Removing a chamber's directory removes the chamber
    Given a chamber joined by Alice
    When the server is stopped
    And the chamber's directory is removed
    And the server is started again
    And a visitor requests the chamber page
    Then the request is rejected with status 404 and code "unknown_chamber"

  @PER-3b @OPS-8 @http
  Scenario: A retry after a restart returns the original seq
    Given a chamber with Alice connected
    When Alice adds 3 notes
    And Alice resubmits the first op after the server restarts
    Then the response carries seq 1

  @PER-3 @OPS-12 @http
  Scenario: A batch survives a restart
    Given a chamber with Alice connected
    When Alice sends a batch adding a note "A" at (10, 10) and a note "B" at (50, 10)
    And the server restarts
    And Alice reconnects
    Then Alice's snapshot has "B" at (50, 10)

  @PER-2b @http
  Scenario: A flushed op survives a crash
    Given a chamber with Alice connected
    When Alice adds a note "Scrap" at (1, 2)
    And the chamber has been flushed
    And the server is killed with SIGKILL
    And the server is started again
    And Alice reconnects
    Then Alice's snapshot has "Scrap" at (1, 2)

  @PER-2b @http
  Scenario: A graceful stop writes pending ops
    Given a server configured with:
      | flush_interval_seconds | 60 |
    And a chamber with Alice connected
    And a note "Scrap" at (1, 2)
    When the server restarts
    And Alice reconnects
    Then Alice's snapshot has "Scrap" at (1, 2)

  @PER-2b @http @slow
  Scenario: An unloaded chamber keeps its ops through a crash
    Given a server configured with:
      | flush_interval_seconds | 60  |
      | idle_unload_seconds    | 0.5 |
    And a chamber with Alice connected
    And a note "Scrap" at (1, 2)
    And Alice disconnected
    And the chamber has been unloaded
    When the server is killed with SIGKILL
    And the server is started again
    And Alice reconnects
    Then Alice's snapshot has "Scrap" at (1, 2)

  @PER-2e @http
  Scenario: The last member leaving writes pending ops
    Given a server configured with:
      | flush_interval_seconds | 60 |
    And a chamber with Alice connected
    When Alice adds a note "Scrap" at (1, 2)
    And Alice disconnects
    And the chamber has been flushed
    And the server is killed with SIGKILL
    And the server is started again
    And Alice reconnects
    Then Alice's snapshot has "Scrap" at (1, 2)

  @PER-2f @http
  Scenario: A write that drops ops is reported at error
    Given a chamber with Alice connected
    And the chamber's directory has been removed
    When Alice adds a note "Scrap" at (1, 2)
    Then the server reports at error 1 op lost from the chamber within 2 seconds

  @PER-2c @http @slow
  Scenario: A crash under load leaves consistent state
    Given a chamber with Alice connected
    When Alice adds notes while the server is killed with SIGKILL
    And the server is started again
    And Alice reconnects
    Then Alice's snapshot has one note for each seq up to its snapshot seq

  @PER-2c @PER-2g @PER-2h @http
  Scenario: A crash keeps what a refused write dropped
    Given a chamber with Alice connected
    And the chamber's database refuses every write
    When Alice adds a note "Dropped" at (1, 2)
    And the chamber has been flushed
    And the chamber's database accepts writes again
    And Alice adds a note "Kept" at (5, 6)
    And the chamber has been flushed
    And the server is killed with SIGKILL
    And the server is started again
    And Alice reconnects
    Then Alice's snapshot has "Dropped" at (1, 2)

  @PER-2h @http
  Scenario: A graceful restart keeps what a refused write dropped
    Given a chamber with Alice connected
    And the chamber's database refuses every write
    When Alice adds a note "Dropped" at (1, 2)
    And the chamber's full state has been refused
    And the chamber's database accepts writes again
    And the server restarts
    And Alice reconnects
    Then Alice's snapshot has "Dropped" at (1, 2)

  @PER-3 @http
  Scenario: A restart preserves objects
    Given a chamber with Alice connected
    And a note "Scrap" at (1, 2)
    When the server restarts
    And Alice reconnects
    Then Alice's snapshot has "Scrap" at (1, 2)

  @PER-3 @OBJ-14d @decorations @http
  Scenario: A restart keeps a line's decorations
    Given a chamber with Alice connected
    And a line "Rope" from (0, 0) to (40, 20) with decorations "double, crossed"
    When the server restarts
    And Alice reconnects
    Then Alice's snapshot has "Rope" with decorations "double, crossed"

  @PER-3 @OBJ-15c @poiicons @http
  Scenario: A restart keeps a POI's icon
    Given a chamber with Alice connected
    And a POI "Statue" at (0, 0) sized 10 by 10 with icon "triangle"
    When the server restarts
    And Alice reconnects
    Then Alice's snapshot has "Statue" with icon "triangle"

  @PER-3 @OBJ-15 @poikinds @http
  Scenario: A restart keeps an ellipse POI's shape
    Given a chamber with Alice connected
    And an ellipse POI "Altar" at (0, 0) sized 20 by 20
    When the server restarts
    And Alice reconnects
    Then Alice's snapshot has "Altar" with shape "ellipse"

  @PER-3 @OBJ-18 @http
  Scenario: A restart keeps a frame and its children
    Given a chamber with Alice connected
    And a frame "Keep" at (100, 100) sized 200 by 150 labelled "Lower Abbey"
    And a note "Scrap" at (5, 6) inside "Keep"
    When the server restarts
    And Alice reconnects
    Then Alice's snapshot has "Scrap" at (5, 6) inside "Keep"
    And Alice's snapshot has "Keep" labelled "Lower Abbey"

  @ROOM-6c @PER-3 @http
  Scenario: A restart keeps a cascaded delete
    Given a chamber with Alice connected
    And a rect room "Hall" at (100, 100) sized 40 by 20
    And a note "Scrap" at (5, 6) inside "Hall"
    When Alice deletes "Hall"
    And the server restarts
    And Alice reconnects
    Then Alice's snapshot has 0 objects

  @PER-3 @http
  Scenario: A restart preserves chamber meta
    Given a chamber with Alice connected
    And Alice renamed the chamber to "The Drowned Hall"
    When the server restarts
    And Alice reconnects
    Then Alice's snapshot has the chamber name "The Drowned Hall"

  @PER-3 @http
  Scenario: A restart continues the seq sequence
    Given a chamber with Alice connected
    And Alice added 3 notes
    When the server restarts
    And Alice adds a note "Next" at (1, 2)
    Then the response carries seq 4

  @PER-3 @http
  Scenario: A session survives a restart
    Given a chamber joined by Alice
    When the server restarts
    And Alice connects
    Then Alice's first event is a snapshot with fields "client_id, meta, seq, objects, peers"

  @PER-4 @http
  Scenario: Truncation leaves the board intact
    Given a server configured with:
      | op_log_retain_bytes | 45000 |
    And a chamber with Alice connected
    And Alice added 11 notes with 10000 characters of text each
    And the chamber's op log has been truncated
    When the server restarts
    And Alice reconnects
    Then Alice's snapshot has 11 objects

  @PER-4 @PER-3 @http
  Scenario: Truncation keeps seq numbering
    Given a server configured with:
      | op_log_retain_bytes | 45000 |
    And a chamber with Alice connected
    And Alice added 11 notes with 10000 characters of text each
    And the chamber's op log has been truncated
    When the server restarts
    And Alice adds a note "Next" at (1, 2)
    Then the response carries seq 12

  @PER-2 @PER-4f @http
  Scenario: Truncation removes the oldest ops past the byte budget
    Given a server configured with:
      | op_log_retain_bytes | 45000 |
    And a chamber with Alice connected
    When Alice adds 11 notes with 10000 characters of text each
    Then 7 ops are removed from the chamber's op log

  @PER-4f @http
  Scenario: An op log within the slack is not truncated
    Given a server configured with:
      | op_log_retain_bytes | 45000 |
    And a chamber with Alice connected
    When Alice adds 10 notes with 10000 characters of text each
    And the chamber has been flushed
    Then the chamber's op log is not truncated

  @PER-4d @http
  Scenario: A zero op_log_retain_bytes removes every op
    Given a server configured with:
      | op_log_retain_bytes | 0 |
    And a chamber with Alice connected
    When Alice adds 7 notes with 10000 characters of text each
    Then 7 ops are removed from the chamber's op log

  @PER-3 @PER-4d @http
  Scenario: A restart after an emptied op log continues the seq sequence
    Given a server configured with:
      | op_log_retain_bytes | 0 |
    And a chamber with Alice connected
    And Alice added 7 notes with 10000 characters of text each
    And the chamber's op log has been truncated
    When the server restarts
    And Alice adds a note "Next" at (1, 2)
    Then the response carries seq 8

  @PER-3b @OPS-8 @http
  Scenario: A retry after a restart is recognized with an emptied op log
    Given a server configured with:
      | op_log_retain_bytes | 0 |
    And a chamber with Alice connected
    And Alice added 7 notes with 10000 characters of text each
    And the chamber's op log has been truncated
    When Alice resubmits the op with seq 7 after the server restarts
    Then the response carries seq 7

  @PER-3b @PER-2g @http
  Scenario: A retry after a restart returns a dropped op's seq
    Given a chamber with Alice connected
    And the chamber's database refuses every write
    When Alice adds 2 notes
    And the chamber has been flushed
    And the chamber's database accepts writes again
    And Alice adds a note "Kept" at (5, 6)
    And the chamber has been flushed
    And Alice resubmits the first op after the server restarts
    Then the response carries seq 1

  @PER-4f @http
  Scenario: A truncation removes an op larger than the byte budget
    Given a server configured with:
      | op_log_retain_bytes | 45000 |
    And a chamber with Alice connected
    When Alice adds a note with 120000 characters of text
    Then 1 op is removed from the chamber's op log

  @PER-4g @http
  Scenario: An op larger than the byte budget is applied
    Given a server configured with:
      | op_log_retain_bytes | 45000 |
    And a chamber with Alice connected
    When Alice adds a note with 120000 characters of text
    Then the op is applied

  @PER-4e @http
  Scenario: A revert's restored objects count toward the byte budget
    Given a server configured with:
      | op_log_retain_bytes | 0 |
    And a chamber with Alice connected
    And a note "Tome" with 40000 characters of text
    And Alice deleted "Tome"
    When Alice reverts her delete of "Tome"
    Then 3 ops are removed from the chamber's op log

  @CONF-3 @http
  Scenario: The withdrawn op_log_retain key has no effect
    Given a server configured with:
      | op_log_retain | 5 |
    And a chamber with Alice connected
    When Alice adds 70 notes
    And the chamber has been flushed
    Then the chamber's op log is not truncated

  @PER-5 @http
  Scenario: An image is named by its content hash
    Given a chamber joined by Alice
    When Alice uploads a PNG
    Then the file name is the SHA-256 of the bytes with extension "png"

  @PER-5 @http
  Scenario: Identical uploads return the same file
    Given a chamber joined by Alice
    When Alice uploads a PNG
    And Alice uploads the same PNG again
    Then both uploads return the same file

  @PER-5b @http
  Scenario: Deleting an image object keeps its file
    Given a chamber with Alice connected
    And Alice uploaded a 300 by 200 PNG
    And an image "Map" referencing that upload sized 300 by 200
    When Alice deletes "Map"
    And Alice requests that upload
    Then the response status is 200

  @PER-6 @http
  Scenario: A stopped server's data directory restores completely
    Given a chamber with Alice connected
    And a note "Scrap" at (1, 2)
    When the server is stopped
    And the data directory is copied to a new location
    And a new server is started on the copy
    And Alice reconnects
    Then Alice's snapshot has "Scrap" at (1, 2)

  @PER-7 @http
  Scenario: SIGTERM exits cleanly
    Given a chamber with Alice connected
    When the server receives SIGTERM
    Then the server process exits with status 0 within 5 seconds

  @PER-7b @http
  Scenario: Unwritable ops at SIGTERM fail the exit status
    Given a server configured with:
      | flush_interval_seconds | 60 |
    And a chamber with Alice connected
    And another process holds a write lock on the chamber's database
    And a note "Scrap" at (1, 2)
    When the server receives SIGTERM
    Then the server process exits with a non-zero status within 10 seconds
    And the server reports at error 1 op lost from the chamber within 1 seconds

  @PER-7c @http
  Scenario: Dropped ops alone leave the exit status 0
    Given a chamber with Alice connected
    And the chamber's database refuses every write
    When Alice adds a note "Dropped" at (1, 2)
    And the chamber has been flushed
    And the server receives SIGTERM
    Then the server process exits with status 0 within 10 seconds

  @PER-2i @http
  Scenario: An op refused with the full state is dropped
    Given a chamber with Alice connected
    And the chamber's database refuses every write
    When Alice adds a note "Dropped" at (1, 2)
    And the chamber has been flushed
    And Alice adds a note "Held" at (5, 6)
    And the chamber has been flushed
    And the server receives SIGTERM
    Then the server process exits with status 0 within 10 seconds

  @PER-8 @http
  Scenario: An older chamber upgrades before serving
    Given a chamber with Alice connected
    And a note "Scrap" at (1, 2)
    When the server is stopped
    And the chamber's database is returned to the older format
    And the server is started again
    Then the chamber's upgrade is logged
    When Alice reconnects
    Then Alice's snapshot has "Scrap" at (1, 2)

  @PER-8b @http
  Scenario: A failed upgrade leaves other chambers available
    Given a healthy older chamber and an older chamber whose upgrade fails
    When a visitor requests the failed chamber's page
    Then the response status is 500
    And the failed chamber's upgrade failure is logged
    When Alice reconnects
    Then Alice's snapshot has "Kept" at (1, 2)

  @PER-8c @http
  Scenario: An older chamber restored while serving waits for restart
    Given a chamber with Alice connected
    And a note "Scrap" at (1, 2)
    When the server is stopped
    And the chamber's older database is set aside
    And the server is started again
    And the set-aside chamber is put back
    And a visitor requests the chamber page
    Then the response status is 500
    When the server restarts
    And Alice reconnects
    Then Alice's snapshot has "Scrap" at (1, 2)

  @PER-8c @http
  Scenario: An unsupported chamber format does not open
    Given a newer chamber and a chamber without a format stamp
    When a visitor requests the newer chamber's page
    Then the response status is 500
    When a visitor requests the unstamped chamber's page
    Then the response status is 500
    When a visitor requests the landing page
    Then the response status is 200
