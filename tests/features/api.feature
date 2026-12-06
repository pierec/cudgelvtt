@api
Feature: API surface
  The routes, error format, and image handling the client relies on.

  @API-1 @http
  Scenario: The landing page offers both forms
    When a visitor requests the landing page
    Then the response status is 200
    And the page shows the create-chamber form
    And the page shows the join form

  @API-1 @http
  Scenario: Static assets are served
    When a visitor requests a static asset referenced by the board shell
    Then the response status is 200

  @API-10 @http
  Scenario: A static asset carries a revalidation tag
    When a visitor requests a static asset referenced by the board shell
    Then the response has header "Cache-Control" of "no-cache"
    And the response carries a strong entity tag

  @API-10b @http
  Scenario: A static asset with a current tag is not resent
    Given a visitor holds the entity tag of a static asset referenced by the board shell
    When the visitor requests that asset with its entity tag
    Then the response status is 304
    And the response has no body
    And the response carries a strong entity tag

  @API-10c @http
  Scenario: A static asset with a stale tag is resent in full
    Given a visitor holds a static asset referenced by the board shell
    When the visitor requests that asset with the entity tag "0000000000000000"
    Then the response status is 200
    And the response body is the whole asset

  @API-10d @http
  Scenario: A static asset keeps its tag across a restart
    Given a visitor holds the entity tag of a static asset referenced by the board shell
    When the server restarts
    And the visitor requests that asset again
    Then the response carries the same entity tag

  @API-10d @http
  Scenario: Static assets with different content carry different tags
    When a visitor requests every static asset referenced by the board shell
    Then each asset carries a different entity tag

  @API-10e @http
  Scenario: An uploaded image carries a long-lived cache tag
    Given a chamber joined by Alice
    And Alice uploaded a 300 by 200 PNG
    When Alice requests that upload
    Then the response has header "Cache-Control" of "private, max-age=2592000, immutable"
    And the response carries a strong entity tag
    And the entity tag names the uploaded image

  @API-10h @http
  Scenario: A skull clip carries a long-lived cache tag
    When a visitor requests the static asset "/static/skull-chatter.mp3"
    Then the response has header "Cache-Control" of "private, max-age=2592000, immutable"
    And the response carries a strong entity tag

  @API-10f @http
  Scenario: An uploaded image with a current tag is not resent
    Given a chamber joined by Alice
    And Alice uploaded a 300 by 200 PNG
    And Alice holds the entity tag of that upload
    When Alice requests that upload with its entity tag
    Then the response status is 304
    And the response has no body

  @API-10g @http
  Scenario: An uploaded image with a stale tag is resent in full
    Given a chamber joined by Alice
    And Alice uploaded a 300 by 200 PNG
    When Alice requests that upload with a stale entity tag
    Then the response status is 200
    And the response body is the uploaded image
    And the entity tag names the uploaded image

  @API-10f @CHAM-6 @http
  Scenario: An upload revalidation needs a session
    Given a chamber joined by Alice
    And Alice uploaded a 300 by 200 PNG
    And Alice holds the entity tag of that upload
    And Alice's session cookie is missing
    When Alice requests that upload with its entity tag
    Then the request is rejected with status 401 and code "invalid_session"

  @API-10i @ui
  Scenario: A fresh upload is not requested again after reload
    Given a chamber joined by Alice
    And Alice uploaded a 300 by 200 PNG
    And a board open for Alice
    And an image "Map" referencing that upload at (40, 40) sized 75 by 50
    When Alice reloads the page
    Then Alice's render list includes "Map"
    And the server saw one upload request in total

  @API-4 @http
  Scenario: Errors are JSON with a code
    Given a visitor created a chamber named "Keep"
    When Alice joins with the obol "WRONGWRNG"
    Then the response content type is "application/json"
    And the response has fields "error"

  @API-4 @API-12 @http
  Scenario Outline: A request not listing HTML gets a JSON error
    When a visitor requests the path "/nowhere" accepting "<accept>"
    Then the request is rejected with status 404 and code "not_found"

    Examples:
      | accept                |
      | */*                   |
      | application/json      |
      | text/css,*/*;q=0.1    |
      | text/*                |
      | application/xhtml+xml |
      | text/html;q=0         |
      | text/html;q=0.0       |

  @API-12 @CONF-5b @http
  Scenario: A browser gets a JSON error from the metrics listener
    Given a server configured with:
      | metrics.enable | true |
    When a visitor's browser requests the path "/nowhere" on the metrics listener
    Then the request is rejected with status 404 and code "not_found"

  @API-12 @http
  Scenario Outline: A request listing HTML is shown the error page
    When a visitor requests the path "/nowhere" accepting "<accept>"
    Then the response status is 404
    And the response content type is "text/html"

    Examples:
      | accept                            |
      | text/html                         |
      | TEXT/HTML;level=1;q=0.5           |
      | application/json, text/html;q=0.1 |

  @API-12 @UI-94 @http
  Scenario Outline: A browser is shown the dead end for a missing path
    When a visitor's browser requests the path "<path>"
    Then the response status is 404
    And the response content type is "text/html"
    And the page's heading reads "A dead end. This path leads nowhere."

    Examples:
      | path                |
      | /nowhere            |
      | /static/nowhere.css |

  @API-12 @UI-94 @http
  Scenario Outline: A browser is shown the dead end for a nonexistent chamber
    When a visitor's browser requests the <page> of a nonexistent chamber
    Then the response status is 404
    And the response content type is "text/html"
    And the page's heading reads "A dead end. This path leads nowhere."

    Examples:
      | page              |
      | chamber page      |
      | chamber join page |
      | obol reveal page  |

  @API-12b @UI-94b @http
  Scenario: A browser is shown the failure page for a chamber that cannot be read
    Given a chamber whose storage cannot be read
    When a visitor's browser requests that chamber's page
    Then the response status is 500
    And the response content type is "text/html"
    And the page's heading reads "The chamber will not open. Try again in a moment."

  @API-13 @http
  Scenario: A note's text arrives in its op event as UTF-8
    Given a chamber with Alice and Bob connected
    When Alice adds a note "Hub" at (0, 0) with text "Zażółć gęślą jaźń, Борин, 日本語 🎲"
    Then Bob's op event writes the text of "Hub" as "Zażółć gęślą jaźń, Борин, 日本語 🎲"

  @API-13 @http
  Scenario: A snapshot carries note text as UTF-8
    Given a chamber joined by Bob
    And a note "Hub" at (0, 0) with text "Zażółć gęślą jaźń, Борин, 日本語 🎲"
    When Bob connects
    Then Bob's snapshot writes the text of "Hub" as "Zażółć gęślą jaźń, Борин, 日本語 🎲"

  @API-13 @http
  Scenario: A changed display name comes back as UTF-8
    Given a chamber joined by Alice
    When Alice changes the display name to "Żaneta Борина 🎲"
    Then the response writes the name as "Żaneta Борина 🎲"

  @API-13b @http
  Scenario: Control characters in stored text arrive escaped
    Given a chamber joined by Bob
    And a note "Hub" at (0, 0) stored with text of the characters U+0009, U+005C, U+0001, U+007F, U+0085, U+2028 and U+2029
    When Bob connects
    Then Bob's snapshot writes the text of "Hub" as "\t\\\u0001\u007f\u0085\u2028\u2029"

  @API-1 @API-5 @http
  Scenario Outline: A supported image format uploads
    Given a chamber joined by Alice
    When Alice uploads a 300 by 200 <format> image
    Then the response status is 201
    And the upload reports natural size 300 by 200

    Examples:
      | format |
      | PNG    |
      | JPEG   |
      | WebP   |
      | GIF    |

  @API-5 @http
  Scenario: A format is detected from content
    Given a chamber joined by Alice
    When Alice uploads a PNG declared as "image/gif"
    Then the file name has extension "png"

  @API-5 @http
  Scenario Outline: An unsupported upload is refused
    Given a chamber joined by Alice
    When Alice uploads <content>
    Then the request is rejected with status 415 and code "unsupported_image"

    Examples:
      | content                     |
      | an SVG document             |
      | a plain text file           |
      | a text file named image.png |

  @API-1 @API-6 @http
  Scenario: A stored image is served with its type
    Given a chamber joined by Alice
    And Alice uploaded a 300 by 200 PNG
    When Alice requests that upload
    Then the response status is 200
    And the response content type is "image/png"

  @API-6 @http
  Scenario: Image responses forbid content sniffing
    Given a chamber joined by Alice
    And Alice uploaded a 300 by 200 PNG
    When Alice requests that upload
    Then the response has header "X-Content-Type-Options" of "nosniff"

  @API-7 @http
  Scenario Outline: A bad image path is not found
    Given a chamber joined by Alice
    When Alice requests the image path "<path>"
    Then the request is rejected with status 404 and code "not_found"

    Examples:
      | path                         |
      | missing.png                  |
      | ..%2F..%2Findex.db           |
      | ..%2Fchamber.db              |

  @API-7 @http
  Scenario: Another chamber's image is not found
    Given a chamber joined by Alice
    And Alice uploaded a 300 by 200 PNG
    And another chamber joined by Bob
    When Bob requests Alice's upload through the other chamber
    Then the request is rejected with status 404 and code "not_found"

  @API-9 @http
  Scenario: A created chamber's response names its request id
    When a visitor creates a chamber named "Keep"
    Then the response names a request id

  @API-9 @http
  Scenario: A refused join's response names its request id
    Given a visitor created a chamber named "Keep"
    When Alice joins with that chamber's id and the secret "WRNGWRNGW"
    Then the response names a request id

  @API-9 @http
  Scenario: A redirect names its request id
    Given a visitor created a chamber named "Keep"
    When a visitor requests the chamber page using the lowercase id
    Then the response names a request id

  @API-9 @http
  Scenario: An event stream's response names its request id
    Given a chamber joined by Alice
    When Alice connects
    Then the response names a request id

  @API-9b @http
  Scenario: An incoming request id is kept
    When a visitor creates a chamber named "Keep" with the request id "proxy-42:a.b_C"
    Then the response names the request id "proxy-42:a.b_C"

  @API-9b @http
  Scenario Outline: A malformed incoming request id is replaced with a generated one
    When a visitor creates a chamber named "Keep" with a request id <malformed>
    Then the response names a generated request id

    Examples:
      | malformed        |
      | of 65 characters |
      | holding a space  |
      | holding a slash  |
      | that is empty    |

  @API-9b @http
  Scenario: Repeated incoming request ids are replaced with a generated one
    When a visitor creates a chamber named "Keep" with the request ids "proxy-1" and "proxy-2"
    Then the response names a generated request id

  @API-9c @http
  Scenario: Two requests get different generated request ids
    When a visitor creates a chamber named "Keep"
    And a visitor creates a chamber named "Hall"
    Then the last two responses name different generated request ids
