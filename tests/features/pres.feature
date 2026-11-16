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
  Scenario: The top bar counts connected members
    Given a board open for Alice
    And a board open for Bob in the same chamber
    Then Alice's roster count is 2

  @PRES-2b @ui
  Scenario: The roster starts closed
    Given a board open for Alice
    Then Alice's roster is closed

  @PRES-2b @ui
  Scenario: The roster lists connected members
    Given a board open for Alice
    And a board open for Bob in the same chamber
    When Alice opens the roster
    Then Alice's roster shows "Alice, Bob"

  @PRES-2c @ui
  Scenario: Clicking the count again closes the roster
    Given a board open for Alice
    And Alice opened the roster
    When Alice clicks the roster count
    Then Alice's roster is closed

  @PRES-2c @ui
  Scenario: Esc closes the roster
    Given a board open for Alice
    And Alice opened the roster
    When Alice presses Esc
    Then Alice's roster is closed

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

  @PRES-3b @http
  Scenario: A member's first connection is logged as present
    Given a chamber joined by Alice
    When Alice connects
    Then the server log records "event=member_present" at info for Alice

  @PRES-3b @http
  Scenario: A member's second connection logs no further presence
    Given a chamber with Alice connected
    When Alice opens a second connection
    Then the server log records "event=member_present" for Alice exactly once

  @PRES-3c @http
  Scenario: A member's last disconnection is logged as absent
    Given a chamber with Alice connected
    When Alice disconnects
    Then the server log records "event=member_absent" at info for Alice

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

  @PRES-8 @ui
  Scenario: Another member's arrival is announced
    Given a board open for Alice
    When Bob joins the chamber
    And Bob connects
    Then Alice sees a join notice naming "Bob"

  @PRES-8b @ui
  Scenario: Another member's departure is announced
    Given a chamber with Bob connected
    And a board open for Alice in the same chamber
    When Bob disconnects
    Then Alice sees a leave notice naming "Bob"

  @PRES-8c @ui
  Scenario: Another member's rename is announced
    Given a chamber with Bob connected
    And a board open for Alice in the same chamber
    When Bob changes the display name to "Ann"
    Then Alice sees a rename notice naming "Bob" and "Ann"

  @PRES-8d @ui
  Scenario: A member's own rename is not announced to them
    Given a board open for Alice
    When Alice renames on the board to "Ann"
    Then Alice sees no presence notice

  @PRES-8e @ui
  Scenario: Members present on entry are not announced
    Given a chamber with Bob connected
    When a board opens for Alice in the same chamber
    Then Alice sees no presence notice

  @PRES-8e @ui
  Scenario: Members present after a reconnect are not announced
    Given a chamber with Bob connected
    And a board open for Alice in the same chamber
    And Alice's connection was lost
    When the connection returns
    Then Alice sees no presence notice
