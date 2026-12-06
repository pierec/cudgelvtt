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

  @CHAM-1k @http
  Scenario Outline: A chamber name holding a control character is rejected at creation
    When a visitor creates a chamber named the characters U+0041, <character> and U+0042
    Then the request is rejected with status 422 and code "invalid_name"

    Examples:
      | character |
      | U+0009    |
      | U+000A    |
      | U+0001    |
      | U+007F    |
      | U+0085    |
      | U+2028    |

  @CHAM-1k @http
  Scenario: An outer line break leaves a chamber name valid
    When a visitor creates a chamber named the characters U+0041, U+0042 and U+000A
    Then the response status is 201

  @CHAM-1e @API-8 @http
  Scenario: A chamber opens with the operator's danake
    Given a server whose chambers open with the danake "BONE-COIN-7"
    When a visitor creates a chamber named "Keep" with the danake "BONE-COIN-7"
    Then the response status is 201
    And the response has fields "id, obol, url"

  @CHAM-1e @API-4 @http
  Scenario: A wrong danake is refused
    Given a server whose chambers open with the danake "BONE-COIN-7"
    When a visitor creates a chamber named "Keep" with the danake "TIN-COIN-7"
    Then the request is rejected with status 403 and code "invalid_danake"

  @CHAM-1e @http
  Scenario: A missing danake is refused
    Given a server whose chambers open with the danake "BONE-COIN-7"
    When a visitor creates a chamber named "Keep"
    Then the request is rejected with status 403 and code "invalid_danake"

  @CHAM-1e @http
  Scenario: A refused danake opens no chamber
    Given a server configured with:
      | creation.mode   | danake      |
      | creation.danake | BONE-COIN-7 |
      | quotas.chambers | 1           |
    And a visitor tried to create a chamber named "Lost" with the danake "TIN-COIN-7"
    When a visitor creates a chamber named "Keep" with the danake "BONE-COIN-7"
    Then the response status is 201

  @CHAM-1f @http
  Scenario Outline: Case and separators in the danake are ignored
    Given a server whose chambers open with the danake "BONE-COIN-7"
    When a visitor creates a chamber named "Keep" with the danake "<written>"
    Then the response status is 201

    Examples:
      | written        |
      | bone-coin-7    |
      | BONECOIN7      |
      | BO NEC-OIN 7   |

  @CHAM-1g @http
  Scenario: A danake sent to a free server is ignored
    When a visitor creates a chamber named "Keep" with the danake "TIN-COIN-7"
    Then the response status is 201

  @CHAM-1h @http
  Scenario Outline: A free server refuses a danake that is not a string
    When a visitor creates a chamber named "Keep" with the JSON danake <value>
    Then the request is rejected with status 400 and code "invalid_payload"

    Examples:
      | value     |
      | 7         |
      | null      |
      | ["BONE"]  |

  @CHAM-1h @http
  Scenario Outline: A danake server refuses a danake that is not a string
    Given a server whose chambers open with the danake "BONE-COIN-7"
    When a visitor creates a chamber named "Keep" with the JSON danake <value>
    Then the request is rejected with status 400 and code "invalid_payload"

    Examples:
      | value     |
      | 7         |
      | null      |
      | ["BONE"]  |

  @CHAM-1i @http
  Scenario: The operator's danake stays out of the server log
    Given a server whose chambers open with the danake "BONE-COIN-7"
    When a visitor creates a chamber named "Keep" with the danake "BONE-COIN-7"
    Then no server log line contains the danake "BONE-COIN-7"

  @CHAM-1i @http
  Scenario: A refused danake stays out of the server log
    Given a server whose chambers open with the danake "BONE-COIN-7"
    When a visitor creates a chamber named "Keep" with the danake "TIN-COIN-7"
    Then no server log line contains the danake "TIN-COIN-7"

  @CHAM-1j @http
  Scenario: The operator's danake never reaches disk
    Given a server whose chambers open with the danake "BONE-COIN-7"
    And a visitor created a chamber named "Keep" with the danake "BONE-COIN-7"
    When the server is stopped
    Then no file in the data directory contains the danake "BONE-COIN-7"

  @CHAM-1j @http
  Scenario: No response carries the operator's danake
    Given a server whose chambers open with the danake "BONE-COIN-7"
    And a visitor created a chamber named "Keep" with the danake "BONE-COIN-7"
    And a visitor tried to create a chamber named "Lost" with the danake "TIN-COIN-7"
    When a visitor requests the path "/"
    And a visitor requests the chamber join page
    Then no response so far contains the danake "BONE-COIN-7"

  @UI-86 @ui
  Scenario: Opening a chamber on a danake server asks for the danake
    Given a server whose chambers open with the danake "BONE-COIN-7"
    And a visitor on the landing page
    When the visitor creates a chamber
    Then the landing page shows the danake step in place of the join-or-open choice

  @UI-86b @ui
  Scenario: The danake step takes focus
    Given a server whose chambers open with the danake "BONE-COIN-7"
    And a visitor on the landing page
    When the visitor creates a chamber
    Then the danake field has the focus

  @UI-86c @UI-10d @ui
  Scenario: The operator's danake reveals the obol
    Given a server whose chambers open with the danake "BONE-COIN-7"
    And a visitor on the danake step of the landing page
    When the visitor pays the danake "BONE-COIN-7"
    Then the obol is displayed
    And the created chamber has a generated name

  @UI-86d @ui
  Scenario: A wrong danake shows the ferryman's refusal
    Given a server whose chambers open with the danake "BONE-COIN-7"
    And a visitor on the danake step of the landing page
    When the visitor pays the danake "TIN-COIN-7"
    Then the landing page alerts "The ferryman does not take that coin."
    And the landing page still shows the danake step

  @UI-86e @ui
  Scenario Outline: Leaving the danake step returns to the choice
    Given a server whose chambers open with the danake "BONE-COIN-7"
    And a visitor on the danake step of the landing page
    When the visitor leaves the danake step with <way>
    Then the landing page shows the join-or-open choice
    And the "Open a New Chamber" button has the focus

    Examples:
      | way             |
      | the Back button |
      | the Escape key  |

  @CONF-8 @ui
  Scenario: The landing page of a danake server admits a visitor with the obol alone
    Given a server whose chambers open with the danake "BONE-COIN-7"
    And a visitor created a chamber named "Keep" with the danake "BONE-COIN-7"
    And a visitor on the landing page
    When the visitor joins with the obol of that chamber
    Then the visitor is on the board of that chamber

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

  @CHAM-2b @http
  Scenario: A lowercase chamber join link redirects to the canonical join page
    Given a visitor created a chamber named "Keep"
    When a visitor requests the chamber join page using the lowercase id
    Then the response status is 308
    And the response redirects to the canonical chamber join page

  @CHAM-2b @http
  Scenario: A lowercase obol reveal link redirects to the canonical obol reveal route
    Given a visitor created a chamber named "Keep"
    When a visitor requests the obol reveal page using the lowercase id
    Then the response status is 308
    And the response redirects to the canonical obol reveal route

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

  @CHAM-4l @http
  Scenario: The session cookie stays out of the server log
    Given a chamber joined by Alice
    When Alice connects
    Then no server log line contains a session cookie issued to Alice

  @CHAM-4n @http
  Scenario Outline: A request without a session sets no cookie
    Given a chamber joined by Alice
    And an image "Map" on the board
    When a visitor without a session requests <what>
    Then the response sets no cookie

    Examples:
      | what                       |
      | the landing page           |
      | a static asset             |
      | the chamber page           |
      | the chamber's join page    |
      | the chamber's image        |
      | the chamber's event stream |

  @CHAM-4n @http
  Scenario: Creating a chamber sets no cookie
    When a visitor creates a chamber named "Keep"
    Then the response status is 201
    And the response sets no cookie

  @CHAM-4n @http
  Scenario: A refused join sets no cookie
    Given a visitor created a chamber named "Keep"
    When Alice joins with that chamber's id and the secret "WRNGWRNGW"
    Then the request is rejected with status 403 and code "invalid_obol"
    And the response sets no cookie

  @CHAM-4n @http
  Scenario: A tampered session sets no cookie on the chamber page
    Given a chamber joined by Alice
    And Alice's session cookie is tampered
    When Alice loads the chamber page
    Then the response sets no cookie

  @CHAM-4o @http
  Scenario: A rejoin sets only the session cookie
    Given a chamber joined by Alice
    When Alice joins that chamber
    Then the response sets only Alice's session cookie

  @CHAM-4o @http
  Scenario: A join through the chamber's path sets only the session cookie
    Given a chamber joined by Alice
    When Alice joins that chamber through its path
    Then the response sets only Alice's session cookie

  @CHAM-4o @http
  Scenario: Loading the chamber page sets only the session cookie
    Given a chamber joined by Alice
    When Alice loads the chamber page
    Then the response sets only Alice's session cookie

  @CHAM-4o @http
  Scenario: A rename sets only the session cookie
    Given a chamber joined by Alice
    When Alice changes the display name to "Alicia"
    Then the response sets only Alice's session cookie

  @CHAM-4o @http
  Scenario: A name redrawn on connecting sets only the session cookie
    Given a chamber with Bob connected and Alice away
    And Bob took the name "Alice"
    When Alice connects
    Then the response sets only Alice's session cookie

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

  @CHAM-4p @http
  Scenario Outline: A display name holding a control character is refused
    Given a chamber joined by Alice
    When Alice changes the display name to the characters U+0041, <character> and U+0042
    Then the request is rejected with status 422 and code "invalid_display_name"

    Examples:
      | character |
      | U+0009    |
      | U+000A    |
      | U+0001    |
      | U+007F    |
      | U+009B    |
      | U+2029    |

  @CHAM-4p @http
  Scenario: An outer tab leaves a display name valid
    Given a chamber joined by Alice
    When Alice changes the display name to the characters U+0009, U+0041 and U+0042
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
  Scenario: An unauthenticated visitor is sent to the chamber join page
    Given a visitor created a chamber named "Keep"
    When a visitor requests the chamber page
    Then the response status is 303
    And the response redirects to the chamber join page

  @API-1 @http
  Scenario: An unauthenticated visitor is sent to the chamber join page from the obol reveal route
    Given a visitor created a chamber named "Keep"
    When a visitor requests the obol reveal page
    Then the response status is 303
    And the response redirects to the chamber join page

  @API-1 @http
  Scenario: The chamber join page shows the join form
    Given a visitor created a chamber named "Keep"
    When a visitor requests the chamber join page
    Then the response status is 200
    And the page shows the join form

  @API-1 @http
  Scenario: A joined member gets the board shell
    Given a chamber joined by Alice
    When Alice loads the chamber page
    Then the response status is 200
    And the page shows the board shell

  @API-1 @http
  Scenario: A joined member is sent to the board from the chamber join page
    Given a chamber joined by Alice
    When Alice requests the chamber join page
    Then the response status is 303
    And the response redirects to the canonical chamber page

  @API-1 @http
  Scenario: A joined member is sent to the board from the obol reveal route
    Given a chamber joined by Alice
    When Alice requests the obol reveal page
    Then the response status is 303
    And the response redirects to the canonical chamber page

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
      | reveal |

  @CHAM-7 @http
  Scenario: Any member can rename the chamber
    Given a chamber with Alice and Bob connected
    When Bob renames the chamber to "The Drowned Hall"
    Then Alice receives a meta op naming the chamber "The Drowned Hall"
