@mem
Feature: Resource limits and eviction
  Every resource a chamber can consume has a limit, and idle chambers leave memory.

  @MEM-1 @MEM-1a @http
  Scenario: The object quota rejects further objects
    Given a server configured with:
      | quotas.objects_per_chamber | 2 |
    And a chamber with Alice connected
    And Alice added 2 notes
    When Alice adds a note "Extra" at (1, 2)
    Then the op is rejected with status 422 and code "object_quota_exceeded"

  @OPS-12c @MEM-1a @http
  Scenario: A batch over the object quota adds nothing
    Given a server configured with:
      | quotas.objects_per_chamber | 3 |
    And a chamber with Alice connected
    And Alice added 2 notes
    When Alice sends a batch adding a note "A" at (10, 10) and a note "B" at (50, 10)
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has 2 objects

  @MEM-1a @http
  Scenario: Deleting an object frees quota
    Given a server configured with:
      | quotas.objects_per_chamber | 1 |
    And a chamber with Alice connected
    And a note "Scrap" at (1, 2)
    And Alice deleted "Scrap"
    When Alice adds a note "Next" at (3, 4)
    Then the op is applied

  @MEM-1h @MEM-1j @http
  Scenario: The state quota rejects a further note
    Given a server configured with:
      | quotas.chamber_state_bytes | 10000 |
    And a chamber with Alice connected
    And Alice added a note with 6000 characters of text
    When Alice adds a note with 6000 characters of text
    Then the op is rejected with status 422 and code "state_quota_exceeded"

  @MEM-1h @http @slow
  Scenario: The default state quota refuses a note past 16 MiB
    Given a chamber with Alice connected
    And Alice added 66 notes with 253000 characters of text each
    When Alice adds a note with 100000 characters of text
    Then the op is rejected with status 422 and code "state_quota_exceeded"

  @MEM-1j @http
  Scenario: A text edit past the state quota is refused
    Given a server configured with:
      | quotas.chamber_state_bytes | 10000 |
    And a chamber with Alice connected
    And a note "Scrap" at (1, 2)
    When Alice sets the text of "Scrap" to 12000 characters
    Then the op is rejected with status 422 and code "state_quota_exceeded"

  @OPS-12c @MEM-1j @http
  Scenario: A batch past the state quota adds nothing
    Given a server configured with:
      | quotas.chamber_state_bytes | 10000 |
    And a chamber with Alice connected
    When Alice sends a batch adding 2 notes with 6000 characters of text each
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot has 0 objects

  @MEM-1j @http
  Scenario: A batch ending within the state quota applies
    Given a server configured with:
      | quotas.chamber_state_bytes | 10000 |
    And a chamber with Alice connected
    And a note "Old" with 6000 characters of text
    When Alice sends a batch adding a note with 6000 characters of text, then deleting "Old"
    Then the op is applied

  @MEM-1i @http
  Scenario: A long label counts toward the state quota
    Given a server configured with:
      | quotas.chamber_state_bytes | 10000 |
    And a chamber with Alice connected
    When Alice adds a room with a 12000-character label
    Then the op is rejected with status 422 and code "state_quota_exceeded"

  @MEM-1h @http
  Scenario: Deleting a note frees state quota
    Given a server configured with:
      | quotas.chamber_state_bytes | 10000 |
    And a chamber with Alice connected
    And a note "Old" with 6000 characters of text
    And Alice deleted "Old"
    When Alice adds a note with 6000 characters of text
    Then the op is applied

  @MEM-1k @http
  Scenario: A chamber over a lowered state quota takes a shrinking edit
    Given a server configured with:
      | quotas.chamber_state_bytes | 20000 |
    And a chamber with Alice connected
    And a note "Big" with 12000 characters of text
    When the server restarts configured with:
      | quotas.chamber_state_bytes | 10000 |
    And Alice sets the text of "Big" to 11000 characters
    Then the op is applied

  @UNDO-18 @MEM-1l @ui
  Scenario: An undo past the revert memory is discarded with a notice
    Given a server configured with:
      | quotas.revert_bytes | 4096 |
    And a board open for Alice containing a note "Scrap" at (40, 40)
    And a note "Tome" with 6000 characters of text
    And Alice dragged "Scrap" to (150, 120)
    And another member deleted "Tome"
    When Alice presses undo
    Then Alice sees a notice saying "That is too old to undo."
    And "Scrap" is at (150, 120) in Alice's model

  @MEM-1m @http
  Scenario Outline: The oldest revert records are dropped first
    Given a server configured with:
      | quotas.revert_bytes | 16384 |
    And a chamber with Alice connected
    And a note "Old" with 6000 characters of text
    And a note "Mid" with 6000 characters of text
    And a note "New" with 6000 characters of text
    And Alice deleted "Old"
    And Alice deleted "Mid"
    And Alice deleted "New"
    When Alice reverts her delete of <note>
    Then the revert is <verdict>

    Examples:
      | note  | verdict            |
      | "Old" | refused as expired |
      | "Mid" | applied            |

  @MEM-1m @http
  Scenario: A revert record larger than the limit is not kept
    Given a server configured with:
      | quotas.revert_bytes | 4096 |
    And a chamber with Alice connected
    And a note "Tome" with 6000 characters of text
    And Alice deleted "Tome"
    When Alice reverts her last op
    Then the op is rejected with status 409 and code "revert_expired"

  @MEM-1m @http
  Scenario: Records of adds count toward the revert memory
    Given a server configured with:
      | quotas.revert_bytes | 4096 |
    And a chamber with Alice connected
    And Alice added a note "First" at (1, 2)
    And Alice added 20 notes
    When Alice reverts her add of "First"
    Then the revert is refused as expired

  @OPS-16e @MEM-1a @http
  Scenario: A revert swapping objects at the object quota applies
    Given a server configured with:
      | quotas.objects_per_chamber | 2 |
    And a chamber with Alice connected
    And a note "Old" at (1, 2)
    And a note "Keep" at (3, 4)
    And Alice sent a batch deleting "Old" and adding a note "New" at (5, 6)
    When Alice reverts her last op
    Then the op is applied

  @MEM-1n @http @slow
  Scenario: An unloaded chamber keeps no revert records
    Given a server configured with:
      | idle_unload_seconds | 0.5 |
    And a chamber with Alice connected
    And a note "Scrap" at (40, 40)
    And Alice moved "Scrap" to (150, 120)
    And Alice disconnected
    And the chamber has been unloaded
    When Alice reverts her last op
    Then the op is rejected with status 409 and code "revert_expired"

  @MEM-1n @http
  Scenario: A restarted server keeps no revert records
    Given a chamber with Alice connected
    And a note "Scrap" at (40, 40)
    And Alice moved "Scrap" to (150, 120)
    When the server restarts
    And Alice reverts her last op
    Then the op is rejected with status 409 and code "revert_expired"

  @MEM-1o @http
  Scenario: Revert records leave the state quota alone
    Given a server configured with:
      | quotas.chamber_state_bytes | 10000 |
    And a chamber with Alice connected
    And a note "Old" with 6000 characters of text
    And Alice deleted "Old"
    When Alice reverts her last op
    Then the op is applied

  @MEM-1o @http
  Scenario: Revert records count toward the loaded bytes
    Given a chamber with Alice connected
    And a note "Tome" with 100000 characters of text
    When Alice deletes "Tome"
    Then the estimated loaded bytes are at least 100000

  @OPS-10f @MEM-1b @http
  Scenario: An op body over the limit is rejected
    Given a server configured with:
      | quotas.op_payload_bytes | 1024 |
    And a chamber with Alice connected
    When Alice adds a note with 2000 characters of text
    Then the op is rejected with status 413 and code "payload_too_large"

  @MEM-1b @http
  Scenario: An op within the size limit applies
    Given a server configured with:
      | quotas.op_payload_bytes | 4096 |
    And a chamber with Alice connected
    When Alice adds a note with 2000 characters of text
    Then the op is applied

  @MEM-1b @http
  Scenario: An op body under the default limit applies
    Given a chamber with Alice connected
    When Alice adds a note with 200000 characters of text
    Then the op is applied

  @MEM-1c @http
  Scenario: An oversized image is rejected
    Given a server configured with:
      | quotas.image_bytes | 1024 |
    And a chamber joined by Alice
    When Alice uploads a 4096-byte PNG
    Then the request is rejected with status 413 and code "image_too_large"

  @MEM-1d @http
  Scenario: The chamber image quota rejects a further upload
    Given a server configured with:
      | quotas.chamber_images_bytes | 4096 |
    And a chamber joined by Alice
    And Alice uploaded a 3000-byte PNG
    When Alice uploads a different 3000-byte PNG
    Then the request is rejected with status 422 and code "image_quota_exceeded"

  @MEM-1g @http
  Scenario: A repeated image counts once
    Given a server configured with:
      | quotas.chamber_images_bytes | 4096 |
    And a chamber joined by Alice
    And Alice uploaded a 3000-byte PNG
    When Alice uploads the same PNG again
    Then the response status is 201

  @MEM-1p @http
  Scenario Outline: An image over the pixel limit is refused
    Given a server configured with:
      | quotas.image_pixels | 10000 |
    And a chamber joined by Alice
    When Alice uploads a 101 by 100 <format> image
    Then the request is rejected with status 413 and code "image_too_large"

    Examples:
      | format |
      | PNG    |
      | JPEG   |
      | WebP   |
      | GIF    |

  @MEM-1p @http
  Scenario: An image at the pixel limit uploads
    Given a server configured with:
      | quotas.image_pixels | 10000 |
    And a chamber joined by Alice
    When Alice uploads a 100 by 100 PNG image
    Then the response status is 201

  @MEM-1p @http
  Scenario: A PNG header declaring an enormous size is refused
    Given a chamber joined by Alice
    When Alice uploads a PNG header declaring 4294967295 by 4294967295
    Then the request is rejected with status 413 and code "image_too_large"

  @MEM-1q @http
  Scenario Outline: A GIF frame beyond its screen counts toward the pixel limit
    Given a server configured with:
      | quotas.image_pixels | 10000 |
    And a chamber joined by Alice
    When Alice uploads a 100 by 100 GIF whose <which> frame is <w> by <h> at (<x>, <y>)
    Then the request is rejected with status 413 and code "image_too_large"

    Examples:
      | which  | w   | h   | x  | y |
      | first  | 200 | 100 | 0  | 0 |
      | second | 60  | 100 | 50 | 0 |

  @MEM-1r @http
  Scenario: A stored image over a lowered pixel limit is still served
    Given a server configured with:
      | quotas.image_pixels | 100000 |
    And a chamber joined by Alice
    And Alice uploaded a 300 by 200 PNG
    When the server restarts configured with:
      | quotas.image_pixels | 10000 |
    And Alice requests that upload
    Then the response status is 200

  @MEM-1e @http
  Scenario: The subscriber quota refuses another connection
    Given a server configured with:
      | quotas.subscribers_per_chamber | 2 |
    And a chamber with Alice and Bob connected
    When Carol joins the chamber
    And Carol connects
    Then the request is rejected with status 429 and code "subscriber_limit"

  @MEM-1f @http
  Scenario: The chamber quota refuses another chamber
    Given a server configured with:
      | quotas.chambers | 1 |
    And a visitor created a chamber named "Keep"
    When a visitor creates a chamber named "Second"
    Then the request is rejected with status 429 and code "chamber_limit"

  @MEM-2 @ui
  Scenario: A quota rejection shows a notice
    Given a server configured with:
      | quotas.objects_per_chamber | 1 |
    And a board open for Alice containing a note "Scrap" at (40, 40)
    When Alice places a note "Extra"
    Then Alice has 1 notice

  @MEM-3 @http @slow
  Scenario: An idle chamber is unloaded
    Given a server configured with:
      | idle_unload_seconds | 0.5 |
    And a chamber with Alice connected
    When Alice disconnects
    Then the chamber is unloaded within 2 seconds

  @MEM-3 @http @slow
  Scenario: A connected chamber stays loaded
    Given a server configured with:
      | idle_unload_seconds | 0.5 |
    And a chamber with Alice connected
    When 2 seconds pass
    Then the chamber is not unloaded

  @MEM-3b @http @slow
  Scenario: Reconnecting after an unload restores identical state
    Given a server configured with:
      | idle_unload_seconds | 0.5 |
    And a chamber with Alice connected
    And a note "Scrap" at (1, 2)
    And Alice disconnected
    And the chamber has been unloaded
    When Alice reconnects
    Then the chamber is loaded within 2 seconds
    And Alice's snapshot has "Scrap" at (1, 2)

  @MEM-3d @http @slow
  Scenario: A chamber that dropped ops unloads once its state is written
    Given a server configured with:
      | idle_unload_seconds | 0.5 |
    And a chamber with Alice connected
    And the chamber's database refuses every write
    When Alice adds a note "Dropped" at (1, 2)
    And the chamber has been flushed
    And the chamber's database accepts writes again
    And Alice disconnects
    Then the chamber is unloaded within 5 seconds

  @MEM-3d @http @slow
  Scenario: A chamber whose state cannot be written stays loaded
    Given a server configured with:
      | idle_unload_seconds | 0.5 |
    And a chamber with Alice connected
    And the chamber's database refuses every write
    When Alice adds a note "Dropped" at (1, 2)
    And the chamber has been flushed
    And Alice disconnects
    Then the chamber is not unloaded

  @MEM-3d @http
  Scenario: A chamber that dropped ops is evicted once its state is written
    Given a server configured with:
      | max_loaded_chambers | 1 |
    And a chamber "First" with Bob connected
    And the chamber's database refuses every write
    When Bob adds a note "Dropped" at (1, 2)
    And the chamber has been flushed
    And the chamber's database accepts writes again
    And Bob disconnects
    And Alice joins and connects to a new chamber
    Then chamber "First" is evicted within 5 seconds

  @MEM-4 @http
  Scenario: The least recently used idle chamber is evicted
    Given a server configured with:
      | max_loaded_chambers | 1 |
    And a chamber "First" that has been used and left idle
    When Alice joins and connects to a new chamber
    Then chamber "First" is evicted within 2 seconds

  @MEM-4 @http
  Scenario: The byte limit also triggers eviction
    Given a server configured with:
      | max_loaded_bytes | 1 |
    And a chamber "First" that has been used and left idle
    When Alice joins and connects to a new chamber
    Then chamber "First" is evicted within 2 seconds

  @MEM-4b @http
  Scenario: A chamber with subscribers is never evicted
    Given a server configured with:
      | max_loaded_chambers | 1 |
    And a chamber "First" with Bob connected
    When Alice joins and connects to a new chamber
    Then chamber "First" is not evicted

  @MEM-5 @http @slow
  Scenario: A silent connection is closed after the read timeout
    Given a server configured with:
      | read_timeout_seconds | 0.5 |
    When a visitor opens a connection and sends nothing
    Then the server closes the connection without a response within 2 seconds

  @MEM-5 @http @slow
  Scenario: A request body that stops arriving is closed after the read timeout
    Given a server configured with:
      | read_timeout_seconds | 0.5 |
      | body_timeout_seconds | 30  |
    When a visitor sends a chamber creation that stops halfway through its body
    Then the server closes the connection without a response within 2 seconds

  @MEM-5 @MEM-5b @http @slow
  Scenario: A request head arriving in pieces is served
    Given a server configured with:
      | read_timeout_seconds | 1 |
      | head_timeout_seconds | 3 |
    When a visitor requests the landing page in 5 pieces, 0.3 seconds apart
    Then the response status is 200

  @MEM-5b @http @slow
  Scenario: A request head trickled past the head timeout is closed
    Given a server configured with:
      | head_timeout_seconds | 1 |
      | read_timeout_seconds | 5 |
    When a visitor trickles a request head, one byte every 0.1 seconds
    Then the server closes the connection without a response within 3 seconds

  @MEM-5c @http @slow
  Scenario: A request body trickled past the body timeout is closed
    Given a server configured with:
      | body_timeout_seconds | 1 |
      | read_timeout_seconds | 5 |
    When a visitor trickles a chamber creation body, one byte every 0.1 seconds
    Then the server closes the connection without a response within 3 seconds

  @MEM-5c @http @slow
  Scenario: An image uploaded slowly within the body timeout is stored
    Given a server configured with:
      | body_timeout_seconds | 5 |
      | read_timeout_seconds | 1 |
    And a chamber joined by Alice
    When Alice uploads a 4096-byte PNG in 8 pieces, 0.25 seconds apart
    Then the response status is 201

  @MEM-5d @http @slow
  Scenario: A refused request that keeps trickling is closed
    Given a server configured with:
      | body_timeout_seconds | 1 |
      | read_timeout_seconds | 5 |
    And a visitor's unparseable request was refused
    When the visitor keeps sending, one byte every 0.1 seconds
    Then the server closes the connection within 3 seconds of its answer

  @MEM-5e @http @slow
  Scenario: A download read too slowly is cut off
    Given a server configured with:
      | response_timeout_seconds | 1 |
    And a chamber joined by Alice
    And Alice uploaded a 4000000-byte PNG
    When Alice downloads that upload at 10 KB a second
    Then the server cuts off the download within 3 seconds, before the whole image arrives

  @MEM-5f @http @slow
  Scenario: An event stream outlives the connection timeouts
    Given a server configured with:
      | read_timeout_seconds     | 0.5 |
      | head_timeout_seconds     | 0.5 |
      | body_timeout_seconds     | 0.5 |
      | response_timeout_seconds | 0.5 |
    And a chamber with Alice and Bob connected
    When 2 seconds pass
    And Alice adds a note "Late" at (1, 2)
    Then Bob receives "Late" at (1, 2)
