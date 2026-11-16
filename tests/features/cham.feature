@cham
Feature: Chamber lifecycle and sessions
  A chamber is created without an account and entered with its obol alone. Members name themselves once inside.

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

  @CHAM-1d @http
  Scenario: Creating a chamber is logged
    When a visitor creates a chamber named "Keep"
    Then the server log records "event=chamber_created" at info for the chamber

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

  @CHAM-3e @CHAM-4b @http
  Scenario: Joining with a lowercase obol scopes the cookie to the canonical path
    Given a visitor created a chamber named "Keep"
    When Alice joins with the obol in lowercase
    Then the response status is 200
    And the session cookie path is the canonical chamber path

  @CHAM-3 @http
  Scenario: An obol begins with its chamber id
    When a visitor creates a chamber named "Keep"
    Then the obol is the chamber id, a hyphen, and a secret

  @CHAM-3 @http
  Scenario: Obol secrets use the unambiguous alphabet
    When a visitor creates a chamber named "Keep"
    Then the obol secret has 9 characters from "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

  @CHAM-3 @http
  Scenario: Obols differ between chambers
    When a visitor creates 20 chambers
    Then all 20 obols are distinct

  @CHAM-3b @http
  Scenario: The readable obol never reaches disk
    Given a chamber joined by Alice
    When the server is stopped
    Then no file in the data directory contains the obol secret

  @CHAM-3c @http
  Scenario: The obol appears only in the creation response
    Given a chamber joined by Alice
    When Alice loads the chamber page
    And Alice connects
    Then neither the page nor the snapshot contains the obol

  @CHAM-3g @http
  Scenario: The readable obol stays out of the server log
    Given a visitor created a chamber named "Keep"
    When Alice joins that chamber
    And Alice connects
    Then no server log line contains the obol

  @CHAM-3g @http
  Scenario: A refused secret stays out of the server log
    Given a visitor created a chamber named "Keep"
    When Alice joins with that chamber's id and the secret "WRNGWRNGW"
    Then no server log line contains "WRNGWRNGW"

  @CHAM-3e @http
  Scenario: The obol matches regardless of case
    Given a visitor created a chamber named "Keep"
    When Alice joins with the obol in lowercase
    Then the response status is 200

  @CHAM-3f @http
  Scenario Outline: Separators in the obol are ignored
    Given a visitor created a chamber named "Keep"
    When Alice joins with the obol <written>
    Then the response status is 200

    Examples:
      | written                    |
      | without its hyphen         |
      | in groups split by spaces  |

  @CHAM-4 @API-8 @http
  Scenario: Joining with the correct obol succeeds
    Given a visitor created a chamber named "Keep"
    When Alice joins that chamber
    Then the response status is 200
    And the response has fields "id, client_id, name, url"

  @CHAM-4 @http
  Scenario: Joining with a wrong secret is refused
    Given a visitor created a chamber named "Keep"
    When Alice joins with that chamber's id and the secret "WRNGWRNGW"
    Then the request is rejected with status 403 and code "invalid_obol"

  @CHAM-4 @http
  Scenario: Joining with an obol of no chamber is refused
    When Alice joins with the obol "22222222-WRNGWRNGW"
    Then the request is rejected with status 403 and code "invalid_obol"

  @CHAM-4 @http
  Scenario: Joining with a malformed obol is refused
    When Alice joins with the obol "WRONGWRNG"
    Then the request is rejected with status 403 and code "invalid_obol"

  @CHAM-4h @API-8 @http
  Scenario: Joining through a chamber's path with its obol succeeds
    Given a visitor created a chamber named "Keep"
    When Alice joins that chamber through its path
    Then the response status is 200
    And the response has fields "id, client_id, name, url"

  @CHAM-4h @http
  Scenario: Joining through a chamber's path with another chamber's obol is refused
    Given a visitor created a chamber named "Keep"
    And a visitor created a chamber named "Hall"
    When Alice joins "Keep" through its path with the obol of "Hall"
    Then the request is rejected with status 403 and code "invalid_obol"
    And the response issues no session cookie

  @CHAM-4i @http
  Scenario: An accepted join is logged
    Given a visitor created a chamber named "Keep"
    When Alice joins that chamber
    Then the server log records "event=member_joined" at info for Alice

  @CHAM-4j @http
  Scenario: A wrong secret is logged against the obol's chamber
    Given a visitor created a chamber named "Keep"
    When Alice joins with that chamber's id and the secret "WRNGWRNGW"
    Then the server log records "event=obol_rejected" at warn for the chamber

  @CHAM-4j @http
  Scenario: An obol naming no chamber is logged without a chamber id
    When Alice joins with the obol "22222222-WRNGWRNGW"
    Then the server log records "event=obol_rejected" at warn without a chamber id

  @CHAM-4j @http
  Scenario: A malformed obol is logged without a chamber id
    When Alice joins with the obol "WRONGWRNG"
    Then the server log records "event=obol_rejected" at warn without a chamber id

  @CHAM-4k @http
  Scenario: Another chamber's obol at a chamber's path is logged against the path's chamber
    Given a visitor created a chamber named "Keep"
    And a visitor created a chamber named "Hall"
    When Alice joins "Keep" through its path with the obol of "Hall"
    Then the server log records "event=obol_rejected" at warn for chamber "Keep"

  @CHAM-4k @http
  Scenario: A join through the path of no chamber logs no rejected obol
    Given a visitor created a chamber named "Keep"
    When Alice joins through the path of a chamber that does not exist with the obol of "Keep"
    Then the server log has no "event=obol_rejected" line

  @CHAM-4l @http
  Scenario: The session cookie stays out of the server log
    Given a chamber joined by Alice
    When Alice connects
    Then no server log line contains a session cookie issued to Alice

  @CHAM-4m @http
  Scenario: A rename is logged
    Given a chamber with Alice connected
    When Alice changes the display name to "Alicia"
    Then the server log records Alice renamed from "Alice" to "Alicia" at info

  @CHAM-4m @http
  Scenario: A rename while away is logged
    Given a chamber joined by Alice
    When Alice changes the display name to "Alicia"
    Then the server log records Alice renamed from "Alice" to "Alicia" at info

  @CHAM-4m @http
  Scenario: A rename to the same name is logged
    Given a chamber with Alice connected
    When Alice changes the display name to "Alice"
    Then the server log records Alice renamed from "Alice" to "Alice" at info

  @CHAM-4m @http
  Scenario: A refused rename is not logged
    Given a chamber with Alice and Bob connected
    When Bob changes the display name to "alice"
    Then the server log records no rename of Bob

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
    Given a chamber joined by Alice
    When Alice changes the display name to <name>
    Then the request is rejected with status 422 and code "invalid_display_name"

    Examples:
      | name                |
      | an empty name       |
      | a whitespace name   |
      | a 41-character name |

  @CHAM-4e @http
  Scenario: A 40-character display name is accepted
    Given a chamber joined by Alice
    When Alice changes the display name to a 40-character name
    Then the response status is 200

  @CHAM-4f @http
  Scenario: A newcomer is named a lost soul
    Given a chamber with Alice connected
    When a newcomer joins the chamber
    Then the newcomer is named "Lost soul #" and 4 characters from "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

  @CHAM-4g @API-8 @http
  Scenario: A rename answers with the new name
    Given a chamber joined by Alice
    When Alice changes the display name to "Ann"
    Then the response status is 200
    And the response has fields "client_id, name"
    And the response names "Ann"

  @CHAM-4g @http
  Scenario: A rename keeps the client id
    Given a chamber joined by Alice
    When Alice changes the display name to "Ann"
    Then the response carries Alice's client id

  @CHAM-4g @http
  Scenario: A rename re-issues the session cookie with the new name
    Given a chamber with Alice connected
    When Alice changes the display name to "Ann"
    And Alice disconnects
    And Alice connects
    Then Alice's snapshot lists "Ann" once

  @CHAM-4g @CHAM-4b @http
  Scenario: A rename re-issues a cookie with its protective attributes
    Given a chamber joined by Alice
    When Alice changes the display name to "Ann"
    Then the session cookie has attribute "HttpOnly"
    And the session cookie path is the canonical chamber path

  @CHAM-5b @CHAM-5c @http
  Scenario: A rename to a connected member's name is refused
    Given a chamber with Alice and Bob connected
    When Bob changes the display name to "Alice"
    Then the request is rejected with status 409 and code "name_taken"

  @CHAM-5b @http
  Scenario: Taken names compare ignoring case
    Given a chamber with Alice and Bob connected
    When Bob changes the display name to "aLICE"
    Then the request is rejected with status 409 and code "name_taken"

  @CHAM-5c @http
  Scenario: A member may recase their own name
    Given a chamber with Alice connected
    When Alice changes the display name to "ALICE"
    Then the response status is 200

  @CHAM-5c @http
  Scenario: An absent member's name is free
    Given a chamber with Bob connected and Alice away
    When Bob changes the display name to "Alice"
    Then the response status is 200

  @CHAM-5d @http
  Scenario: A returning member whose name was taken becomes a lost soul
    Given a chamber with Bob connected and Alice away
    And Bob took the name "Alice"
    When Alice connects
    Then Alice's snapshot names Alice a lost soul

  @CHAM-5d @http
  Scenario: A returning member's lost-soul name is kept in the session
    Given a chamber with Bob connected and Alice away
    And Bob took the name "Alice"
    When Alice connects
    Then Alice's event stream response issues a session cookie with that lost-soul name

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
      | missing                    | name   |
      | tampered                   | events |
      | tampered                   | ops    |
      | tampered                   | img    |
      | tampered                   | name   |
      | issued for another chamber | events |
      | issued for another chamber | ops    |
      | issued for another chamber | img    |
      | issued for another chamber | name   |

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
      | name   |
      | events |
      | ops    |
      | img    |

  @CHAM-7 @http
  Scenario: Any member can rename the chamber
    Given a chamber with Alice and Bob connected
    When Bob renames the chamber to "The Drowned Hall"
    Then Alice receives a meta op naming the chamber "The Drowned Hall"
