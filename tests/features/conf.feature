@conf
Feature: Server configuration
  The server runs with no configuration and takes overrides from a file or the environment.

  @CONF-1 @http
  Scenario: The server starts with no configuration
    When the server is started in an empty directory on a free port
    Then the server accepts requests

  @CONF-1 @CONF-3 @http
  Scenario: The data directory defaults to ./data
    When the server is started in an empty directory on a free port
    And a visitor creates a chamber named "Keep"
    Then a "data" directory exists in the working directory

  @CONF-2 @http
  Scenario: The default config file is read from the working directory
    Given a working directory with "cudgelvtt.conf" containing:
      """
      # the data lives elsewhere
      data_dir = ./elsewhere
      """
    When the server is started in that directory on a free port
    And a visitor creates a chamber named "Keep"
    Then a "elsewhere" directory exists in the working directory

  @CONF-2 @http
  Scenario: The --config flag selects a config file
    Given a config file "custom.conf" containing:
      """
      data_dir = ./custom-data
      """
    When the server is started with --config "custom.conf" on a free port
    And a visitor creates a chamber named "Keep"
    Then a "custom-data" directory exists in the working directory

  @CONF-2b @http
  Scenario: An environment variable overrides a key
    When the server is started with environment "VTT_DATA_DIR" set to "./from-env" on a free port
    And a visitor creates a chamber named "Keep"
    Then a "from-env" directory exists in the working directory

  @CONF-2b @http
  Scenario: Dotted keys map to underscored variables
    Given a server configured through the environment with:
      | VTT_QUOTAS_CHAMBERS | 1 |
    And a visitor created a chamber named "Keep"
    When a visitor creates a chamber named "Second"
    Then the request is rejected with status 429 and code "chamber_limit"

  @CONF-2b @http
  Scenario: The environment wins over the file
    Given a working directory with "cudgelvtt.conf" containing:
      """
      data_dir = ./from-file
      """
    When the server is started with environment "VTT_DATA_DIR" set to "./from-env" on a free port
    And a visitor creates a chamber named "Keep"
    Then a "from-env" directory exists in the working directory

  @CONF-2c @http
  Scenario: An unknown key stops startup
    Given a working directory with "cudgelvtt.conf" containing:
      """
      listen.prot = 9000
      """
    When the server is started in that directory
    Then the server exits non-zero naming "listen.prot"

  @CONF-2c @http
  Scenario: An invalid value stops startup
    Given a working directory with "cudgelvtt.conf" containing:
      """
      listen.port = many
      """
    When the server is started in that directory
    Then the server exits non-zero naming "listen.port"

  @CONF-2c @http
  Scenario: A bad metrics port stops startup while metrics are off
    Given a working directory with "cudgelvtt.conf" containing:
      """
      metrics.enable = false
      metrics.port = many
      """
    When the server is started in that directory
    Then the server exits non-zero naming "metrics.port"

  @CONF-2c @http
  Scenario: An unknown environment variable is ignored
    When the server is started with environment "VTT_LISTEN_PROT" set to "9000" on a free port
    Then the server accepts requests

  @CONF-3 @http
  Scenario: The listen port comes from configuration
    When the server is started in an empty directory on a free port
    Then the server accepts requests on that port

  @CONF-3 @http
  Scenario: An unsupported log level stops startup
    Given a working directory with "cudgelvtt.conf" containing:
      """
      log_level = chatty
      """
    When the server is started in that directory
    Then the server exits non-zero naming "log_level"

  @CONF-4 @http
  Scenario: Every server log line starts with a timestamp, a level and an event
    Given a chamber with Alice connected
    When Alice adds a note "Scrap" at (1, 2)
    And the chamber has been flushed
    Then every server log line starts with a timestamp, a level and an event

  @CONF-4 @http
  Scenario: A startup error is a log line
    Given a working directory with "cudgelvtt.conf" containing:
      """
      listen.prot = 9000
      """
    When the server is started in that directory
    Then the server exits non-zero naming "listen.prot"
    And every server log line starts with a timestamp, a level and an event

  @CONF-4b @http
  Scenario: A display name with spaces and quotes is quoted in the log
    Given a chamber joined by Alice
    And Alice changed the display name to:
      """
      Al "the bold"
      """
    When Alice connects
    Then the line logged for Alice's connection carries the display name:
      """
      "Al \"the bold\""
      """

  @CONF-4b @http
  Scenario: An unknown argument with a line break stays on one log line
    When the server is run with the argument:
      """
      --bogus
      ts=1 level=error event=forged
      """
    Then the server exits non-zero naming "--bogus"
    And every server log line starts with a timestamp, a level and an event
    And a server log line carries the value:
      """
      "--bogus\nts=1 level=error event=forged"
      """

  @CONF-3 @CONF-4c @http
  Scenario: Debug lines are omitted at the default level
    Given a server left at the default log level
    And a chamber with Alice connected
    When Alice adds a note "Scrap" at (1, 2)
    Then the server log has no debug line

  @CONF-4c @http
  Scenario: Info lines are omitted at the warn level
    Given a server configured with:
      | log_level           | warn |
      | idle_unload_seconds | 0.2  |
    And a chamber with Alice connected
    When Alice disconnects
    Then the server log has no info line

  @CONF-4c @http
  Scenario: Warn lines are written at the warn level
    Given a server configured with:
      | log_level | warn |
    And a visitor created a chamber named "Keep"
    When Alice joins with that chamber's id and the secret "WRNGWRNGW"
    Then the server log has a warn line

  @CONF-4d @http
  Scenario: The server writes nothing to standard output
    Given a chamber with Alice connected
    When Alice adds a note "Scrap" at (1, 2)
    And the chamber has been flushed
    Then the server has written nothing to standard output

  @CONF-4e @http
  Scenario: A refused join is logged under its response's request id
    Given a visitor created a chamber named "Keep"
    When Alice joins with that chamber's id and the secret "WRNGWRNGW"
    Then the line logged for the refused join carries the response's request id

  @CONF-4e @API-9b @http
  Scenario: An incoming request id appears in the log
    When a visitor creates a chamber named "Keep" with the request id "proxy-42"
    Then the line logged for the chamber's creation carries the request id "proxy-42"

  @CONF-4f @http
  Scenario: A member's first connection is logged under its stream's request id
    Given a chamber joined by Alice
    When Alice connects
    Then the line logged for Alice's first connection carries the request id of Alice's stream

  @CONF-4f @http
  Scenario: A member's last disconnection is logged under its stream's request id
    Given a chamber with Alice connected
    When Alice disconnects
    Then the line logged for Alice's last disconnection carries the request id of Alice's stream

  @CONF-4f @http @slow
  Scenario: A reset stream's absence is logged under its request id
    Given a server configured with:
      | keepalive_seconds | 0.5 |
    And a chamber with Alice connected
    When Alice's connection is reset
    Then the line logged for Alice's last disconnection carries the request id of Alice's stream

  @CONF-4g @http
  Scenario: A storage write is logged without a request id
    Given a chamber with Alice connected
    When Alice adds a note "Scrap" at (1, 2)
    And the chamber has been flushed
    Then the line logged for the chamber's storage write carries no request id

  @CONF-4h @http
  Scenario: A client's address stays out of the server log
    Given Alice's requests come from the address "127.0.0.77"
    When Alice joins a new chamber
    And Alice connects
    And Alice changes the display name to "Alicia"
    Then no server log line contains "127.0.0.77"

  @CONF-5 @http
  Scenario: The metrics listener is off by default
    When the server is started in an empty directory on a free port
    Then the server listens on that port alone

  @CONF-5b @http
  Scenario: An enabled server serves metrics on its own port
    Given a server configured with:
      | metrics.enable | true |
    When the operator reads the metrics
    Then the metrics are served as Prometheus text

  @CONF-3 @CONF-5b @http
  Scenario: The metrics listener binds to loopback by default
    Given a server configured with:
      | metrics.enable | true |
    When the operator reads the metrics
    Then the metrics port is bound to loopback only

  @CONF-5c @http
  Scenario: The public port does not serve metrics
    Given a server configured with:
      | metrics.enable | true |
    When a visitor requests the path "/metrics"
    Then the request is rejected with status 404 and code "not_found"

  @CONF-5d @http
  Scenario: An occupied metrics port stops startup
    When the server is started with metrics enabled on a port already in use
    Then the server exits non-zero

  @CONF-5e @http
  Scenario: The metrics reveal no chamber or member
    Given a server configured with:
      | metrics.enable | true |
    And a chamber with Alice connected
    And a note "Scrap" at (1, 2)
    When the operator reads the metrics
    Then the metrics name no chamber id, obol, client id or display name

  @CONF-6 @CONF-6b @http
  Scenario: Every metric is listed with its help and type
    Given a server configured with:
      | metrics.enable | true |
    When the operator reads the metrics
    Then the metrics list, each with help and type:
      | cudgelvtt_chambers_loaded         | gauge   |
      | cudgelvtt_chamber_loads_total     | counter |
      | cudgelvtt_chamber_unloads_total   | counter |
      | cudgelvtt_chamber_evictions_total | counter |
      | cudgelvtt_loaded_bytes            | gauge   |
      | cudgelvtt_subscribers             | gauge   |
      | cudgelvtt_ops_applied_total       | counter |
      | cudgelvtt_ops_written_total       | counter |
      | cudgelvtt_ops_lost_total          | counter |
      | cudgelvtt_build_info              | gauge   |

  @CONF-6 @CONF-6c @http
  Scenario: The metrics count a member's ops and connection
    Given a server configured with:
      | metrics.enable | true |
    And a chamber with Alice connected
    When Alice adds 2 notes
    And the chamber has been flushed
    Then the metrics read:
      | cudgelvtt_chambers_loaded       | 1 |
      | cudgelvtt_chamber_loads_total   | 1 |
      | cudgelvtt_subscribers           | 1 |
      | cudgelvtt_ops_applied_total     | 2 |
      | cudgelvtt_ops_written_total     | 2 |
      | cudgelvtt_ops_lost_total        | 0 |

  @CONF-5e @CONF-6 @http
  Scenario: The build info metric carries the server's version
    Given a server configured with:
      | metrics.enable | true |
    When the operator reads the metrics
    Then the build info metric reads 1 labelled with the server's version

  @CONF-5e @CONF-6b @http
  Scenario: Only the build info metric carries a label
    Given a server configured with:
      | metrics.enable | true |
    And a chamber with Alice connected
    When the operator reads the metrics
    Then only the build info metric carries a label

  @CONF-7 @http
  Scenario: The version flag prints the server's version
    When the server is run with "--version"
    Then the server prints its version and exits 0

  @CONF-7 @http
  Scenario: The version flag wins over other arguments
    When the server is run with "--bogus --config missing.conf --version"
    Then the server prints its version and exits 0

  @CONF-7 @http
  Scenario: The version flag reads no configuration
    Given a working directory with "cudgelvtt.conf" containing:
      """
      no_such_key = 1
      """
    When the server is run with "--version"
    Then the server prints its version and exits 0

  @CONF-7 @http
  Scenario: The version flag starts no server
    When the server is run with "--version"
    Then the server prints its version and exits 0
    And no "data" directory exists in the working directory

  @CONF-8 @CONF-3 @http
  Scenario: Chamber creation is free by default
    When the server is started in an empty directory on a free port
    And a visitor creates a chamber named "Keep"
    Then the response status is 201

  @CONF-8 @http
  Scenario: Joining needs no danake on a danake server
    Given a server whose chambers open with the danake "BONE-COIN-7"
    And a visitor created a chamber named "Keep" with the danake "BONE-COIN-7"
    When Alice joins that chamber
    Then the response status is 200

  @CONF-8 @CONF-2b @http
  Scenario: The creation mode can be set through the environment
    Given a server configured through the environment with:
      | VTT_CREATION_MODE   | danake      |
      | VTT_CREATION_DANAKE | BONE-COIN-7 |
    When a visitor creates a chamber named "Keep"
    Then the request is rejected with status 403 and code "invalid_danake"

  @CONF-2c @CONF-8 @http
  Scenario: An unknown creation mode stops startup
    Given a working directory with "cudgelvtt.conf" containing:
      """
      creation.mode = invite
      """
    When the server is started in that directory
    Then the server exits non-zero naming "creation.mode"

  @CONF-8b @http
  Scenario: A danake mode without a danake stops startup
    Given a working directory with "cudgelvtt.conf" containing:
      """
      creation.mode = danake
      """
    When the server is started in that directory
    Then the server exits non-zero naming "creation.danake"

  @CONF-8b @http
  Scenario: A danake shorter than eight characters stops startup
    Given a working directory with "cudgelvtt.conf" containing:
      """
      creation.mode = danake
      creation.danake = AB-CD EF-G
      """
    When the server is started in that directory
    Then the server exits non-zero naming "creation.danake"

  @CONF-8b @http
  Scenario: A danake of eight characters starts the server
    Given a working directory with "cudgelvtt.conf" containing:
      """
      creation.mode = danake
      creation.danake = AB-CD EF-GH
      """
    When the server is started in that directory on a free port
    Then the server accepts requests

  @CONF-3 @CONF-8 @http
  Scenario: A danake on a free server has no effect
    Given a server configured with:
      | creation.danake | BONE-COIN-7 |
    When a visitor creates a chamber named "Keep"
    Then the response status is 201

  @CONF-8b @http
  Scenario: A short danake on a free server stops startup
    Given a working directory with "cudgelvtt.conf" containing:
      """
      creation.danake = AB-CD EF-G
      """
    When the server is started in that directory
    Then the server exits non-zero naming "creation.danake"

  @CONF-9 @CONF-2c @http
  Scenario Outline: A landing source that is not a web address stops startup
    When the server is started with environment "VTT_LANDING_SOURCE_URL" set to "<value>"
    Then the server exits non-zero naming "landing.source_url"

    Examples:
      | value                       |
      | javascript:alert(1)         |
      | github.com/pierec/cudgelvtt |
      | https://                    |
      | ftp://example.org/vtt       |
      | https://example.org/my repo |

  @CONF-9 @http
  Scenario: A plain http landing source starts the server
    When the server is started with environment "VTT_LANDING_SOURCE_URL" set to "http://git.example.org/vtt" on a free port
    And a visitor requests the path "/"
    Then the landing page response links to "http://git.example.org/vtt"

  @CONF-3 @CONF-2b @http
  Scenario: The landing source can be set through the environment
    Given a server configured through the environment with:
      | VTT_LANDING_SOURCE_URL | https://example.org/cudgel |
    When a visitor requests the path "/"
    Then the landing page response links to "https://example.org/cudgel"

  @UI-87 @UI-87b @ui
  Scenario: An operator's landing source replaces the default
    Given a server whose landing source is "http://git.example.org/vtt/"
    When a visitor opens the landing page
    Then the landing page links to "http://git.example.org/vtt/" reading "git.example.org/vtt"

  @UI-87d @ui
  Scenario: An empty landing source hides the link
    Given a server with an empty landing source
    When a visitor opens the landing page
    Then the visitor's page shows no source link

  @UI-87d @ui
  Scenario: An empty landing source hides the chamber join page's link
    Given a server with an empty landing source
    When a visitor opens the chamber join page
    Then the visitor's page shows no source link

  @UI-90e @ui
  Scenario: An empty landing source keeps the privacy disclosure
    Given a server with an empty landing source
    When a visitor opens the landing page
    Then the visitor's page shows the privacy disclosure folded

  @UI-90e @ui
  Scenario: An empty landing source keeps the chamber join page's privacy disclosure
    Given a server with an empty landing source
    When a visitor opens the chamber join page
    Then the visitor's page shows the privacy disclosure folded
