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

  @API-10i @ui
  Scenario: A fresh animated GIF is not requested again after reload
    Given a chamber joined by Alice
    And Alice uploaded the infinite 200 ms red-green-blue GIF fixture
    And a board open for Alice
    And an image "Motion" referencing that upload at (40, 40) sized 64 by 64
    When Alice reloads the page
    Then Alice's render list includes "Motion"
    And Alice's canvas shows green at the center of "Motion"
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

  @API-14 @API-4 @http
  Scenario Outline: A write the browser marks as from another site is refused
    Given a chamber joined by Alice
    When Alice adds a note "Lantern" with Sec-Fetch-Site "<site>" from the server's own origin
    Then the op is rejected with status 403 and code "cross_origin"

    Examples:
      | site       |
      | same-site  |
      | cross-site |

  @API-14 @http
  Scenario Outline: A write the browser marks as its own is accepted whatever its origin
    Given a chamber joined by Alice
    When Alice adds a note "Lantern" with Sec-Fetch-Site "<site>" from "<origin>"
    Then the op is applied

    Examples:
      | site        | origin                  |
      | same-origin | https://vtt.example.org |
      | same-origin | null                    |
      | none        | https://vtt.example.org |

  @API-14b @http
  Scenario: A write from the server's own origin is accepted
    Given a chamber joined by Alice
    When Alice adds a note "Lantern" from the server's own origin
    Then the op is applied

  @API-14b @http
  Scenario: A write whose origin names the requested host is accepted
    Given a chamber joined by Alice
    When Alice adds a note "Lantern" from "https://VTT.Example.org" addressed to the host "vtt.example.org"
    Then the op is applied

  @API-14b @http
  Scenario Outline: A write from another origin is refused
    Given a chamber joined by Alice
    When Alice adds a note "Lantern" from "<origin>"
    Then the op is rejected with status 403 and code "cross_origin"

    Examples:
      | origin                   |
      | https://evil.example.com |
      | http://127.0.0.1         |
      | http://127.0.0.1:1       |

  @API-14b @API-4 @http
  Scenario Outline: Every write route refuses another origin
    Given a chamber with Alice connected
    When Alice requests the <route> route from "https://evil.example.com"
    Then the request is rejected with status 403 and code "cross_origin"

    Examples:
      | route        |
      | chambers     |
      | join         |
      | chamber join |
      | name         |
      | ops          |
      | signals      |
      | img          |

  @API-14c @http
  Scenario: A write from the public base URL is accepted whatever the host
    Given a server configured with:
      | public_base_url | https://vtt.example.org/ |
    And a chamber joined by Alice
    When Alice adds a note "Lantern" from "https://VTT.example.org"
    Then the op is applied

  @API-14c @http
  Scenario: A write from the public base URL's host under another scheme is refused
    Given a server configured with:
      | public_base_url | https://vtt.example.org |
    And a chamber joined by Alice
    When Alice adds a note "Lantern" from "http://vtt.example.org"
    Then the op is rejected with status 403 and code "cross_origin"

  @API-14d @http
  Scenario: A write from the null origin is refused
    Given a chamber joined by Alice
    When Alice adds a note "Lantern" from "null"
    Then the op is rejected with status 403 and code "cross_origin"

  @API-14e @http
  Scenario: A write from outside a browser is accepted
    Given a chamber joined by Alice
    When Alice adds a note "Lantern" at (10, 10)
    Then the op is applied

  @API-14f @http
  Scenario Outline: A write from another origin is refused before any other fault
    Given a chamber joined by Alice
    When Alice sends an op <fault> from "https://evil.example.com"
    Then the request is rejected with status 403 and code "cross_origin"

    Examples:
      | fault                            |
      | without her session cookie       |
      | to a chamber that does not exist |
      | to a path that does not exist    |
      | declared as plain text           |
      | that is not JSON                 |

  @API-14g @http
  Scenario: A write from another origin changes nothing
    Given a chamber with Alice and Bob connected
    When Alice adds a note "Lantern" from "https://evil.example.com"
    Then Bob receives no op within 1 second

  @API-14g @http
  Scenario Outline: A join from another origin sets no cookie
    Given a chamber joined by Alice
    When Alice requests the <route> route from "https://evil.example.com"
    Then the response sets no cookie

    Examples:
      | route        |
      | join         |
      | chamber join |

  @API-14g @http
  Scenario: A chamber creation from another origin opens no chamber
    When a visitor creates a chamber named "Keep" from "https://evil.example.com"
    Then the server holds no chamber

  @API-14 @http
  Scenario Outline: A read the browser marks as from another site is served
    Given a chamber joined by Alice
    When Alice requests the <read> with Sec-Fetch-Site "cross-site"
    Then the response status is 200

    Examples:
      | read         |
      | chamber page |
      | event stream |

  @API-14 @API-14g @ui
  Scenario: A sibling site cannot write to a member's chamber through her browser
    Given a board open for Alice
    When a page from a sibling site in Alice's browser sends her chamber a note "Forged"
    Then the server refuses that page's request with status 403
    And the chamber holds no "Forged"

  @API-15 @API-4 @http
  Scenario Outline: A JSON route refuses a body declared as another type
    Given a chamber with Alice connected
    When Alice requests the <route> route declared as "text/plain"
    Then the request is rejected with status 415 and code "unsupported_media_type"

    Examples:
      | route        |
      | chambers     |
      | join         |
      | chamber join |
      | name         |
      | ops          |
      | signals      |

  @API-15 @http
  Scenario Outline: An op declared as anything but JSON is refused
    Given a chamber joined by Alice
    When Alice requests the ops route declared as "<type>"
    Then the request is rejected with status 415 and code "unsupported_media_type"

    Examples:
      | type                              |
      | application/x-www-form-urlencoded |
      | multipart/form-data               |
      | text/json                         |

  @API-15 @http
  Scenario: An op with no declared type is refused
    Given a chamber joined by Alice
    When Alice requests the ops route with no declared type
    Then the request is rejected with status 415 and code "unsupported_media_type"

  @API-15b @http
  Scenario Outline: A JSON route takes its type in any case and with parameters
    Given a chamber joined by Alice
    When Alice requests the ops route declared as "<type>"
    Then the op is applied

    Examples:
      | type                            |
      | application/json; charset=utf-8 |
      | Application/JSON                |

  @API-15c @http
  Scenario: A bad session outranks a wrong declared type
    Given a chamber joined by Alice
    And Alice's session cookie is missing
    When Alice requests the ops route declared as "text/plain"
    Then the request is rejected with status 401 and code "invalid_session"

  @API-15d @http
  Scenario Outline: A wrong declared type is refused whatever the body
    Given a server configured with:
      | quotas.op_payload_bytes | 1024 |
    And a chamber joined by Alice
    When Alice sends an op <body> declared as "text/plain"
    Then the request is rejected with status 415 and code "unsupported_media_type"

    Examples:
      | body                          |
      | that is not JSON              |
      | larger than the op body limit |

  @API-5 @http
  Scenario: An image declared as plain text is stored
    Given a chamber joined by Alice
    When Alice uploads a PNG declared as "text/plain"
    Then the response status is 201
