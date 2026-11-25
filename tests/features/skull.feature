@skull
Feature: The skull
  The shared skull is a small toggle in the board header with playful banter.

  @SKULL-1 @SYNC-2 @http
  Scenario: A new chamber has the skull off
    Given a chamber joined by Alice
    When Alice connects
    Then Alice's snapshot has the skull off

  @SKULL-2 @OPS-7 @http
  Scenario: Any member can toggle the skull
    Given a chamber with Alice and Bob connected
    When Bob turns the skull on
    Then the op is applied
    And Alice receives a meta op with skull on

  @SKULL-9 @PER-3 @http
  Scenario: A restarted server keeps the skull
    Given a chamber with Alice connected
    When Alice turns the skull on
    And the server restarts
    And Alice reconnects
    Then Alice's snapshot has the skull on

  @SKULL-12 @http
  Scenario: The skull op carries no notice text
    Given a chamber with Alice and Bob connected
    When Alice turns the skull on
    Then Bob's skull op event carries no notice text

  @SKULL-3 @UNDO-12 @ui
  Scenario: The skull is not undoable
    Given a board open for Alice
    When Alice turns the skull on
    Then Alice's undo depth is 0

  @SKULL-4 @ui
  Scenario: The skull button follows the roster count
    Given a board open for Alice
    Then Alice's skull button follows the roster count

  @SKULL-5 @ui
  Scenario Outline: The skull button shows the chamber state
    Given a board open for Alice
    And the skull is <state>
    Then Alice's skull button is <pressed>

    Examples:
      | state | pressed   |
      | off   | unpressed |
      | on    | pressed   |

  @SKULL-6 @ui
  Scenario: A skull click sends one meta op
    Given a board open for Alice
    When Alice turns the skull on
    Then Alice sent exactly 1 op during the gesture
    And Alice's last op sets the skull on

  @SKULL-7 @SYNC-7 @ui
  Scenario: A pending skull toggle leaves the button unchanged
    Given a board open for Alice with the event stream paused
    When Alice turns the skull on
    Then Alice's skull button is unpressed
    When the event stream resumes
    Then Alice's skull button is pressed

  @SKULL-8 @ui
  Scenario: Another member's skull updates from the op event
    Given a board open for Alice
    And a board open for Bob in the same chamber
    When Alice turns the skull on
    Then Bob's skull button is pressed

  @SKULL-9 @ui
  Scenario: A reload keeps the skull on
    Given a board open for Alice
    When Alice turns the skull on
    And Alice reloads the page
    Then Alice's skull button is pressed

  @SKULL-10 @UI-13 @ui
  Scenario: A skull toggle announces the acting member
    Given a board open for Alice
    And a board open for Bob in the same chamber
    When Bob turns the skull on
    Then Alice sees a skull notice naming "Bob"
    And Alice has no notices

  @SKULL-11 @ui
  Scenario: The acting member sees their own skull notice
    Given a board open for Alice
    When Alice turns the skull on
    Then Alice sees a skull notice naming "Alice"

  @SKULL-13 @ui
  Scenario: Two skull toggles show two notices
    Given a board open for Alice
    When Alice turns the skull on
    And Alice turns the skull off
    Then Alice sees 2 skull notices naming "Alice"

  @SKULL-14 @ui
  Scenario: A toggle without a peer shows no notice
    Given a board open for Alice
    When a member who has not connected toggles the skull
    Then Alice's skull button is pressed
    And Alice sees no skull notice

  @SKULL-15 @ui
  Scenario: A skull toggle plays a sound
    Given a board open for Alice
    When Alice turns the skull on
    Then Alice has played 1 skull sound

  @SKULL-15 @ui
  Scenario: A remote toggle plays a sound
    Given a board open for Alice
    And a board open for Bob in the same chamber
    And Alice has interacted with the board
    When Bob turns the skull on
    Then Alice has played 1 skull sound

  @SKULL-16 @http
  Scenario: The skull op carries no sound field
    Given a chamber with Alice and Bob connected
    When Alice turns the skull on
    Then Bob's skull op event carries no sound field

  @SKULL-14 @ui
  Scenario: A toggle without a peer plays no sound
    Given a board open for Alice
    When a member who has not connected toggles the skull
    Then Alice has played no skull sound

  @SKULL-17 @ui
  Scenario: An overlapping toggle plays no sound
    Given a board open for Alice
    And a skull sound is playing for Alice
    When Alice turns the skull off
    Then Alice sees 2 skull notices naming "Alice"
    And Alice has played 1 skull sound

  @SKULL-18 @ui
  Scenario: A dropped sound is not queued
    Given a board open for Alice
    And the skull picks the first clip for Alice
    And a skull sound is playing for Alice
    When Alice turns the skull off
    Then Alice has played no further skull sound after it ends

  @SKULL-19 @ui
  Scenario: A later toggle plays after the sound ends
    Given a board open for Alice
    And a skull sound is playing for Alice
    When Alice's skull sound ends
    And Alice turns the skull off
    Then Alice has played 2 skull sounds
  @SKULL-13 @SYNC-16g @ui
  Scenario: Two unposted skull toggles send two ops
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    And Alice's op requests are held
    When Alice drags "Scrap" to (100, 120)
    And Alice turns the skull on
    And Alice turns the skull on
    And Alice's held ops go through
    Then Alice sent exactly 3 ops during the gesture
    And Alice sees 2 skull notices naming "Alice"

  @SKULL-20 @ui
  Scenario: The board loads without skull clip requests
    Given a chamber joined by Alice
    When Alice opens the board
    Then no skull clip was requested

  @SKULL-20 @SKULL-21 @ui
  Scenario: A repeated skull clip is requested once
    Given a board open for Alice
    And the skull picks the first clip for Alice
    When Alice turns the skull on
    And Alice's skull sound ends
    And Alice turns the skull off
    Then Alice has played 2 skull sounds
    And the skull clip was requested once

  @SKULL-21 @ui
  Scenario: A reload does not request a played skull clip again
    Given a board open for Alice
    And the skull picks the first clip for Alice
    When Alice turns the skull on
    And Alice's skull sound ends
    And Alice reloads the page
    And Alice turns the skull off
    Then Alice has played 1 skull sound
    And the skull clip was requested once
