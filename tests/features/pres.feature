@pres
Feature: Presence
  Members see who is connected. Presence is never stored.

  @PRES-1 @http
  Scenario: Presence is empty after a restart
    Given a chamber with Alice and Bob connected
    When the server restarts
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot lists only "Carol" as a peer

  @PRES-2 @ui
  Scenario: The roster lists connected members
    Given a board open for Alice
    And a board open for Bob in the same chamber
    Then Alice's roster shows "Alice, Bob"
    And Alice's roster count is 2

  @PRES-3 @SYNC-4 @http
  Scenario: A new connection announces a join
    Given a chamber with Alice connected
    When Bob joins the chamber
    And Bob connects
    Then Alice receives a presence event with:
      | status | join |
      | name   | Bob  |
      | count  | 2    |

  @PRES-3 @SYNC-4 @http
  Scenario: A closed connection announces a leave
    Given a chamber with Alice and Bob connected
    When Bob disconnects
    Then Alice receives a presence event with:
      | status | leave |
      | name   | Bob   |
      | count  | 1     |

  @PRES-3 @PRES-5 @http
  Scenario: A second connection announces nothing
    Given a chamber with Alice and Bob connected
    When Alice opens a second connection
    Then Bob receives no presence event within 1 second

  @PRES-5 @http
  Scenario: A member with two tabs counts once
    Given a chamber with Alice connected
    When Alice opens a second connection
    And Bob joins the chamber
    And Bob connects
    Then Bob's snapshot lists 2 peers
    And Bob's snapshot lists "Alice" once

  @PRES-5 @http
  Scenario: Closing one of two tabs announces nothing
    Given a chamber with Alice and Bob connected
    And Alice opens a second connection
    When Alice closes the second connection
    Then Bob receives no presence event within 1 second

  @PRES-6 @http @slow
  Scenario: A vanished connection produces a leave within two keepalives
    Given a server configured with:
      | keepalive_seconds | 0.5 |
    And a chamber with Alice and Bob connected
    When Bob's connection is reset
    Then Alice receives a presence "leave" naming "Bob" within 1.5 seconds

  @PRES-7 @SYNC-4 @http
  Scenario: A rename is announced to the chamber
    Given a chamber with Alice and Bob connected
    When Alice changes the display name to "Ann"
    Then Bob receives a presence event with:
      | status | rename |
      | name   | Ann    |
      | count  | 2      |

  @PRES-7 @http
  Scenario: A rename is announced to the renaming member
    Given a chamber with Alice and Bob connected
    When Alice changes the display name to "Ann"
    Then Alice receives a presence "rename" naming "Ann"

  @PRES-7b @http
  Scenario: A later snapshot carries the new name
    Given a chamber with Alice and Bob connected
    When Alice changes the display name to "Ann"
    And Carol joins the chamber
    And Carol connects
    Then Carol's snapshot lists "Ann" once
