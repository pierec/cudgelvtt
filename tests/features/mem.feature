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

  @MEM-3 @MEM-3c @http @slow
  Scenario: An idle chamber is unloaded
    Given a server configured with:
      | idle_unload_seconds | 0.5 |
    And a chamber with Alice connected
    When Alice disconnects
    Then the server log records "event=chamber_unloaded" for the chamber within 2 seconds

  @MEM-3 @http @slow
  Scenario: A connected chamber stays loaded
    Given a server configured with:
      | idle_unload_seconds | 0.5 |
    And a chamber with Alice connected
    When 2 seconds pass
    Then the server log has no "event=chamber_unloaded" for the chamber

  @MEM-3b @MEM-3c @http @slow
  Scenario: Reconnecting after an unload restores identical state
    Given a server configured with:
      | idle_unload_seconds | 0.5 |
    And a chamber with Alice connected
    And a note "Scrap" at (1, 2)
    And Alice disconnected
    And the server log recorded "event=chamber_unloaded" for the chamber
    When Alice reconnects
    Then the server log records "event=chamber_loaded" for the chamber within 2 seconds
    And Alice's snapshot has "Scrap" at (1, 2)

  @MEM-4 @MEM-3c @http
  Scenario: The least recently used idle chamber is evicted
    Given a server configured with:
      | max_loaded_chambers | 1 |
    And a chamber "First" that has been used and left idle
    When Alice joins and connects to a new chamber
    Then the server log records "event=chamber_evicted" for chamber "First" within 2 seconds

  @MEM-4 @http
  Scenario: The byte limit also triggers eviction
    Given a server configured with:
      | max_loaded_bytes | 1 |
    And a chamber "First" that has been used and left idle
    When Alice joins and connects to a new chamber
    Then the server log records "event=chamber_evicted" for chamber "First" within 2 seconds

  @MEM-4b @http
  Scenario: A chamber with subscribers is never evicted
    Given a server configured with:
      | max_loaded_chambers | 1 |
    And a chamber "First" with Bob connected
    When Alice joins and connects to a new chamber
    Then the server log has no "event=chamber_evicted" for chamber "First"
