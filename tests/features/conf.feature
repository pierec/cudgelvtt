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
    Then the server log records "event=member_present" for Alice with:
      """
      name="Al \"the bold\""
      """

  @CONF-4b @http
  Scenario: A display name with a line break stays on one log line
    Given a chamber joined by Alice
    And Alice changed the display name to:
      """
      Al
      ts=1 level=error event=forged
      """
    When Alice connects
    Then the server log records "event=member_present" for Alice with:
      """
      name="Al\nts=1 level=error event=forged"
      """

  @CONF-3 @CONF-4c @PER-2d @http
  Scenario: Debug lines are omitted at the default level
    Given a server left at the default log level
    And a chamber with Alice connected
    When Alice adds a note "Scrap" at (1, 2)
    Then the server log has no "event=chamber_flushed" for the chamber

  @CONF-4c @MEM-3c @http
  Scenario: Info lines are omitted at the warn level
    Given a server configured with:
      | log_level           | warn |
      | idle_unload_seconds | 0.2  |
    And a chamber with Alice connected
    When Alice disconnects
    Then the server log has no "event=chamber_unloaded" for the chamber

  @CONF-4c @http
  Scenario: Warn lines are written at the warn level
    Given a server configured with:
      | log_level | warn |
    And a visitor created a chamber named "Keep"
    When Alice joins with that chamber's id and the secret "WRNGWRNGW"
    Then the server log records "event=obol_rejected" at warn for the chamber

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
    Then the "event=obol_rejected" line carries the response's request id

  @CONF-4e @API-9b @http
  Scenario: An incoming request id appears in the log
    When a visitor creates a chamber named "Keep" with the request id "proxy-42"
    Then the "event=chamber_created" line carries the request id "proxy-42"

  @CONF-4f @http
  Scenario: A member's first connection is logged under its stream's request id
    Given a chamber joined by Alice
    When Alice connects
    Then the "event=member_present" line for Alice carries the request id of Alice's stream

  @CONF-4f @http
  Scenario: A member's last disconnection is logged under its stream's request id
    Given a chamber with Alice connected
    When Alice disconnects
    Then the "event=member_absent" line for Alice carries the request id of Alice's stream

  @CONF-4f @http @slow
  Scenario: A reset stream's absence is logged under its request id
    Given a server configured with:
      | keepalive_seconds | 0.5 |
    And a chamber with Alice connected
    When Alice's connection is reset
    Then the "event=member_absent" line for Alice carries the request id of Alice's stream

  @CONF-4g @http
  Scenario: A storage write is logged without a request id
    Given a chamber with Alice connected
    When Alice adds a note "Scrap" at (1, 2)
    And the chamber has been flushed
    Then the "event=chamber_flushed" line for the chamber carries no request id
