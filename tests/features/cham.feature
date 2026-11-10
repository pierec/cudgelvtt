@cham
Feature: Chamber lifecycle and sessions
  A chamber is created without an account and entered with a display name and its obol.

  @CHAM-1 @API-1 @API-8 @http
  Scenario: Creating a chamber needs no credentials
    When a visitor creates a chamber named "The Sunken Vault"
    Then the response status is 201
    And the response has fields "id, obol, url"

  @CHAM-1b @http
  Scenario: An unnamed chamber gets the default name
    Given a visitor created a chamber without a name
    When Alice joins that chamber
    And Alice connects
    Then Alice's snapshot has the chamber name "Untitled chamber"

  @CHAM-1c @http
  Scenario Outline: An out-of-range chamber name is rejected at creation
    When a visitor creates a chamber with <name>
    Then the request is rejected with status 422 and code "invalid_name"

    Examples:
      | name                 |
      | an empty name        |
      | a whitespace name    |
      | a 121-character name |

  @CHAM-1c @http
  Scenario: A 120-character chamber name is accepted
    When a visitor creates a chamber with a 120-character name
    Then the response status is 201

  @CHAM-2 @http
  Scenario: Chamber ids use the unambiguous alphabet
    When a visitor creates a chamber named "Keep"
    Then the chamber id has 8 characters from "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

  @CHAM-2 @http
  Scenario: The share URL contains the chamber id
    When a visitor creates a chamber named "Keep"
    Then the response url ends with "/c/" followed by the chamber id

  @CHAM-2b @http
  Scenario: A lowercase chamber link redirects to the canonical id
    Given a visitor created a chamber named "Keep"
    When a visitor requests the chamber page using the lowercase id
    Then the response status is 308
    And the response redirects to the canonical chamber page

  @CHAM-2c @http
  Scenario: Joining through a lowercase id scopes the cookie to the canonical path
    Given a visitor created a chamber named "Keep"
    When Alice joins using the lowercase chamber id
    Then the response status is 200
    And the session cookie path is the canonical chamber path

  @CHAM-3 @http
  Scenario: Obols use the unambiguous alphabet
    When a visitor creates a chamber named "Keep"
    Then the obol has 9 characters from "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

  @CHAM-3 @http
  Scenario: Obols differ between chambers
    When a visitor creates 20 chambers
    Then all 20 obols are distinct

  @CHAM-3b @http
  Scenario: The readable obol never reaches disk
    Given a chamber joined by Alice
    When the server is stopped
    Then no file in the data directory contains the obol

  @CHAM-3c @http
  Scenario: The obol appears only in the creation response
    Given a chamber joined by Alice
    When Alice loads the chamber page
    And Alice connects
    Then neither the page nor the snapshot contains the obol

  @CHAM-3e @http
  Scenario: The obol matches regardless of case
    Given a visitor created a chamber named "Keep"
    When Alice joins with the obol in lowercase
    Then the response status is 200

  @CHAM-4 @API-8 @http
  Scenario: Joining with the correct obol succeeds
    Given a visitor created a chamber named "Keep"
    When Alice joins that chamber
    Then the response status is 200
    And the response has fields "client_id, name"

  @CHAM-4 @http
  Scenario: Joining with a wrong obol is refused
    Given a visitor created a chamber named "Keep"
    When Alice joins with the obol "WRONGWRNG"
    Then the request is rejected with status 403 and code "invalid_obol"

  @CHAM-4b @http
  Scenario Outline: The session cookie carries its protective attributes
    When Alice joins a new chamber
    Then the session cookie has attribute <attribute>

    Examples:
      | attribute                  |
      | "HttpOnly"                 |
      | "SameSite=Lax"             |
      | "Max-Age=2592000"          |

  @CHAM-4b @http
  Scenario: The session cookie is scoped to its chamber
    When Alice joins a new chamber
    Then the session cookie path is the canonical chamber path

  @CHAM-4b @http
  Scenario: An HTTPS deployment marks the cookie Secure
    Given a server configured with:
      | public_base_url | https://vtt.example.org |
    When Alice joins a new chamber
    Then the session cookie has attribute "Secure"

  @CHAM-4b @http
  Scenario: A plain HTTP deployment leaves the cookie non-Secure
    When Alice joins a new chamber
    Then the session cookie lacks attribute "Secure"

  @CHAM-4c @http
  Scenario: Each join mints a distinct client id
    Given a visitor created a chamber named "Keep"
    When Alice joins that chamber
    And Alice joins that chamber again from another browser
    Then the two joins have different client ids

  @CHAM-4c @http
  Scenario: The session identifies its display name
    Given a chamber with Alice and Bob connected
    When Carol joins the chamber
    And Carol connects
    Then Bob receives a presence "join" naming "Carol"

  @CHAM-4d @http
  Scenario: Visiting the chamber renews the session
    Given a chamber joined by Alice
    When Alice loads the chamber page
    Then the response issues a session cookie with "Max-Age=2592000"

  @CHAM-4e @http
  Scenario Outline: An out-of-range display name is refused
    Given a visitor created a chamber named "Keep"
    When someone joins with <name>
    Then the request is rejected with status 422 and code "invalid_display_name"

    Examples:
      | name                |
      | an empty name       |
      | a whitespace name   |
      | a 41-character name |

  @CHAM-5 @http
  Scenario: Two members may share a display name
    Given a chamber with Alice connected
    When a second member joins as "Alice"
    And that member connects
    Then the second snapshot lists 2 peers named "Alice"
    And those peers have different client ids

  @CHAM-6 @API-3 @http
  Scenario Outline: A session-only route refuses a bad cookie
    Given a chamber joined by Alice
    And Alice's session cookie is <cookie_state>
    When Alice requests the <route> route
    Then the request is rejected with status 401 and code "invalid_session"

    Examples:
      | cookie_state               | route  |
      | missing                    | events |
      | missing                    | ops    |
      | missing                    | img    |
      | tampered                   | events |
      | tampered                   | ops    |
      | tampered                   | img    |
      | issued for another chamber | events |
      | issued for another chamber | ops    |
      | issued for another chamber | img    |

  @CHAM-6 @http @slow
  Scenario: An expired session is refused
    Given a server configured with:
      | session_ttl_seconds | 1 |
    And a chamber joined by Alice
    When 2 seconds pass
    And Alice requests the ops route
    Then the request is rejected with status 401 and code "invalid_session"

  @API-1 @http
  Scenario: An unauthenticated visitor gets the join form
    Given a visitor created a chamber named "Keep"
    When a visitor requests the chamber page
    Then the response status is 200
    And the page shows the join form

  @API-1 @http
  Scenario: A joined member gets the board shell
    Given a chamber joined by Alice
    When Alice loads the chamber page
    Then the response status is 200
    And the page shows the board shell

  @UI-12 @http
  Scenario: The server-rendered page escapes the chamber name
    Given a chamber named "<script>alert(1)</script>" joined by Alice
    When Alice loads the chamber page
    Then the page contains no unescaped "<script>alert(1)</script>"

  @CHAM-6b @ui
  Scenario: An expired session opens the rejoin overlay over the board
    Given a board open for Alice containing a note "Scrap" at (40, 40)
    When Alice's session expires
    And Alice places a note "Late"
    Then the rejoin overlay is visible
    And Alice's board still shows "Scrap"

  @CHAM-6c @http
  Scenario Outline: A chamber that does not exist responds not found
    When a visitor requests the <route> route of a nonexistent chamber
    Then the request is rejected with status 404 and code "unknown_chamber"

    Examples:
      | route  |
      | page   |
      | join   |
      | events |
      | ops    |
      | img    |

  @CHAM-7 @http
  Scenario: Any member can rename the chamber
    Given a chamber with Alice and Bob connected
    When Bob renames the chamber to "The Drowned Hall"
    Then Alice receives a meta op naming the chamber "The Drowned Hall"
