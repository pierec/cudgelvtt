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
