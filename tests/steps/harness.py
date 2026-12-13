"""Process control and polling helpers shared by every step module."""

import contextlib
import functools
import os
import re
import signal
import socket
import subprocess
import tempfile
import threading
import time
from collections.abc import Callable
from http.client import HTTPConnection, HTTPException
from pathlib import Path
from typing import IO, TypeVar

from playwright.sync_api import Browser, Error as PlaywrightError, Playwright

T = TypeVar("T")

TOLERANCE = 0.01
ECHO_TOLERANCE = 1e-9
HOST = "127.0.0.1"
START_TIMEOUT_SECONDS = 5.0
PORT_ATTEMPTS = 5
CANNOT_LISTEN = "cannot listen on"
DEFAULT_CONFIG_FILE = "cudgelvtt.conf"
HARNESS_LOG_LEVEL = "debug"
TCP_LISTEN_STATE = "0A"
CHROMIUM_DEFAULT = "/usr/bin/chromium"
MISSING_BROWSER = "Executable doesn't exist"
VERSION_FLAG = "--version"
VERSION_SECONDS = 5.0
SEMVER = re.compile(
    r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)"
    r"(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?"
    r"(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?"
)
VERSION_LINE = re.compile(rf"cudgelvtt ({SEMVER.pattern})")


class ServerStartError(AssertionError):
    """The server exited, or never became ready, when it was expected to serve."""


class PortTaken(ServerStartError):
    """Another process bound the free port between our probe and the server's bind."""


def approx(actual: float, expected: float, tolerance: float = TOLERANCE) -> bool:
    return abs(actual - expected) <= tolerance


def expect_close(actual: float, expected: float, what: str = "value", tolerance: float = TOLERANCE) -> None:
    """Server-computed values and client geometry use the default tolerance; echoed values pass ECHO_TOLERANCE."""
    assert approx(actual, expected, tolerance), f"{what}: expected {expected} (+/-{tolerance}), got {actual}"


def eventually(check: Callable[[], T], timeout: float = 5.0, interval: float = 0.02, what: str = "condition") -> T:
    """Poll `check` until it returns a truthy value without raising AssertionError.

    Returns the truthy value. On timeout, re-raises the last AssertionError or fails with `what`.
    """
    deadline = time.monotonic() + timeout
    last_error: AssertionError | None = None

    while True:
        try:
            value = check()
            if value:
                return value
            last_error = None
        except AssertionError as error:
            last_error = error

        if time.monotonic() >= deadline:
            if last_error is not None:
                raise last_error
            raise AssertionError(f"{what} not met within {timeout} seconds")

        time.sleep(interval)


def expect_eventually(check: Callable[[], T], timeout: float = 5.0, what: str = "condition") -> T:
    """Fail unless `check` becomes truthy (or stops raising AssertionError) within `timeout`."""
    outcome = eventually(check, timeout, what=what)
    assert outcome, what
    return outcome


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind((HOST, 0))
        return probe.getsockname()[1]


def free_port_excluding(excluded: int) -> int:
    """A free port other than `excluded`, for the second listener of one server."""
    for _ in range(PORT_ATTEMPTS):
        candidate = free_port()
        if candidate != excluded:
            return candidate
    raise ServerStartError(f"could not allocate a second free port besides {excluded}")


def port_in_use(port: int) -> bool:
    with socket.socket() as probe:
        try:
            probe.bind((HOST, port))
        except OSError:
            return True
        return False


def proc_address(hex_address: str) -> str:
    """An address as /proc/net/tcp{,6} writes it, in network byte order per 32-bit word, as text."""
    words = [bytes.fromhex(hex_address[i:i + 8])[::-1] for i in range(0, len(hex_address), 8)]
    packed = b"".join(words)
    return socket.inet_ntop(socket.AF_INET if len(packed) == 4 else socket.AF_INET6, packed)


def descriptor_targets(proc: Path) -> list[str]:
    """What each descriptor under `proc` points at; one closed between listing and reading is skipped."""
    try:
        descriptors = list((proc / "fd").iterdir())
    except OSError:
        return []

    targets: list[str] = []
    for descriptor in descriptors:
        with contextlib.suppress(OSError):
            targets.append(os.readlink(descriptor))
    return targets


def listening_sockets(pid: int) -> set[tuple[str, int]]:
    """(address, port) of every TCP socket owned by process `pid` that listens, read from /proc."""
    proc = Path("/proc") / str(pid)
    links = descriptor_targets(proc)
    inodes = {link[len("socket:["):-1] for link in links if link.startswith("socket:[")}
    found: set[tuple[str, int]] = set()

    for table in ("tcp", "tcp6"):
        try:
            rows = (proc / "net" / table).read_text().splitlines()[1:]
        except OSError:
            continue
        for row in rows:
            columns = row.split()
            if len(columns) > 9 and columns[3] == TCP_LISTEN_STATE and columns[9] in inodes:
                address, port = columns[1].rsplit(":", 1)
                found.add((proc_address(address), int(port, 16)))

    return found


def listening_ports(pid: int) -> set[int]:
    """TCP ports on which a socket owned by process `pid` listens, read from /proc."""
    return {port for _, port in listening_sockets(pid)}


def launch_chromium(playwright: Playwright, *, headless: bool = True, slow_mo: float = 0) -> Browser:
    """VTT_CHROMIUM if set; otherwise Playwright's headless shell, which costs about half the CPU, or the system Chromium."""
    configured = os.environ.get("VTT_CHROMIUM")

    if configured is None and headless:
        try:
            return playwright.chromium.launch(headless=True, slow_mo=slow_mo)
        except PlaywrightError as error:
            if MISSING_BROWSER not in error.message:
                raise

    return playwright.chromium.launch(executable_path=configured or CHROMIUM_DEFAULT, headless=headless, slow_mo=slow_mo)


def binary_path() -> str:
    return os.environ.get("VTT_BINARY", os.path.join(os.getcwd(), "out", "cudgelvtt"))


def expect_version_line(stdout: list[str]) -> str:
    """The version named by the one `cudgelvtt <version>` line a `--version` run prints ([CONF-7])."""
    assert len(stdout) == 1, f"--version printed {len(stdout)} lines to standard output, expected 1: {stdout}"
    line = VERSION_LINE.fullmatch(stdout[0])
    assert line is not None, f"--version printed {stdout[0]!r}, not 'cudgelvtt <semver>'"
    return line.group(1)


@functools.cache
def binary_version() -> str:
    """The version the binary under test reports for itself, the string every surface must show."""
    with tempfile.TemporaryDirectory() as workdir:
        env = {k: v for k, v in os.environ.items() if not k.startswith("VTT_")}
        try:
            ran = subprocess.run([binary_path(), VERSION_FLAG], cwd=workdir, env=env, capture_output=True, text=True, timeout=VERSION_SECONDS)
        except subprocess.TimeoutExpired:
            raise AssertionError(f"{binary_path()} {VERSION_FLAG} kept running for {VERSION_SECONDS}s") from None

    assert ran.returncode == 0, f"{binary_path()} {VERSION_FLAG} exited {ran.returncode}: {ran.stdout}{ran.stderr}"
    return expect_version_line(ran.stdout.splitlines())


def env_name(config_key: str) -> str:
    """Environment variable overriding a config key, per [CONF-2b]."""
    return "VTT_" + config_key.upper().replace(".", "_")


def line_with(*needles: str) -> re.Pattern[str]:
    """Pattern matching a log line that contains every needle, in any order."""
    return re.compile("".join(f"(?=.*{re.escape(needle)})" for needle in needles))


class LogBuffer:
    """Thread-safe, searchable record of lines a server wrote."""

    def __init__(self) -> None:
        self._lines: list[str] = []
        self._changed = threading.Condition()

    def append(self, line: str) -> None:
        with self._changed:
            self._lines.append(line)
            self._changed.notify_all()

    def mark(self) -> int:
        with self._changed:
            return len(self._lines)

    def lines(self, since: int = 0) -> list[str]:
        with self._changed:
            return self._lines[since:]

    def text(self) -> str:
        return "\n".join(self.lines())

    def find(self, pattern: str | re.Pattern[str], since: int = 0) -> str | None:
        regex = re.compile(pattern) if isinstance(pattern, str) else pattern
        return next((line for line in self.lines(since) if regex.search(line)), None)

    def wait_for(self, pattern: str | re.Pattern[str], seconds: float, since: int = 0) -> str | None:
        deadline = time.monotonic() + seconds

        with self._changed:
            while True:
                found = self.find(pattern, since)
                remaining = deadline - time.monotonic()
                if found is not None or remaining <= 0:
                    return found
                self._changed.wait(min(remaining, 0.1))


class ServerProcess:
    """Lazy controller of one cudgelvtt process in its own working directory.

    Nothing runs until `start()`. Configuration (`configure`, `set_env`, `write_file`,
    `args`) is applied at the next start, so restarts reuse it.

    `log` records standard error and standard output together, in arrival order, with the
    harness's `---` markers; `stdout` records standard output alone ([CONF-4d]). Unless the
    scenario sets `log_level`, the server runs at `forced_log_level`. Unless the scenario sets
    `metrics.enable` or clears `forced_metrics`, the metrics listener ([CONF-5b]) is enabled, so
    steps can observe unloads, evictions and writes through it. An enabled listener gets a free
    `metrics_port` unless the scenario sets `metrics.port`.
    """

    def __init__(self, binary: str, workdir: Path) -> None:
        self.binary = binary
        self.workdir = workdir
        self.workdir.mkdir(parents=True, exist_ok=True)
        self.env: dict[str, str] = {}
        self.args: list[str] = []
        self.log = LogBuffer()
        self.stdout = LogBuffer()
        self.forced_log_level: str | None = HARNESS_LOG_LEVEL
        self.forced_metrics = True
        self.port: int | None = None
        self.metrics_port: int | None = None
        self._occupied: list[socket.socket] = []
        self.proc: subprocess.Popen[bytes] | None = None
        self._readers: list[threading.Thread] = []

    @property
    def base(self) -> str:
        assert self.port is not None, "server has no port yet; it has not been started"
        return f"http://{HOST}:{self.port}"

    @property
    def running(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    @property
    def ever_started(self) -> bool:
        return self.proc is not None

    @property
    def exit_code(self) -> int | None:
        return None if self.proc is None else self.proc.poll()

    @property
    def output(self) -> str:
        return self.log.text()

    @property
    def data_dir(self) -> Path:
        configured = self.env.get(env_name("data_dir"))
        return (self.workdir / configured) if configured else self.workdir / "data"

    def configure(self, key: str, value: object) -> None:
        """Set a config key through its environment variable ([CONF-2b])."""
        assert not self.running, f"configure({key!r}) must precede server start"
        self.env[env_name(key)] = str(value)

    def set_env(self, name: str, value: str) -> None:
        assert not self.running, f"set_env({name!r}) must precede server start"
        self.env[name] = value

    def write_file(self, relative: str, content: str) -> Path:
        path = self.workdir / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        return path

    def start(self, *, free_port_env: bool = True, wait_ready: bool = True) -> None:
        """Start the process.

        With `free_port_env` the listen host and port are passed through the environment
        (reusing the previous port on restart). With `wait_ready=False` the call returns as
        soon as the process is spawned, for startups expected to fail.
        """
        assert not self.running, "server is already running"

        env = {k: v for k, v in os.environ.items() if not k.startswith("VTT_")}
        env.update(self.env)
        if self.forced_log_level is not None and not self._configured("log_level"):
            env[env_name("log_level")] = self.forced_log_level

        metrics_configured = self._configured("metrics.enable")
        if self.forced_metrics and not metrics_configured:
            env[env_name("metrics.enable")] = "true"

        metrics_enabled = self.forced_metrics or metrics_configured
        picks_metrics_port = metrics_enabled and not self._configured("metrics.port")
        if not picks_metrics_port and env_name("metrics.port") in self.env:
            self.metrics_port = int(self.env[env_name("metrics.port")])

        picks_port = free_port_env and self.port is None and env_name("listen.port") not in self.env
        retries = picks_port or (picks_metrics_port and self.metrics_port is None)

        for attempt in range(PORT_ATTEMPTS if retries else 1):
            if picks_metrics_port:
                self.metrics_port = self.metrics_port or free_port()

            if free_port_env:
                self.port = self.port or int(self.env.get(env_name("listen.port"), 0)) or free_port()

            if metrics_enabled and self.port is not None and self.port == self.metrics_port:
                if picks_metrics_port:
                    self.metrics_port = free_port_excluding(self.port)
                elif picks_port:
                    self.port = free_port_excluding(self.metrics_port)
                else:
                    raise PortTaken(f"the listen port and metrics port are both {self.port}")

            if picks_metrics_port:
                env[env_name("metrics.port")] = str(self.metrics_port)

            if free_port_env:
                env[env_name("listen.host")] = HOST
                env[env_name("listen.port")] = str(self.port)

            since = self._spawn(env)
            if not wait_ready:
                return

            try:
                self._wait_ready(since)
                return
            except PortTaken:
                if attempt == PORT_ATTEMPTS - 1 or not retries:
                    raise
                if picks_port:
                    self.port = None
                if picks_metrics_port:
                    self.metrics_port = None

    def _configured(self, key: str) -> bool:
        """Whether the scenario sets `key` itself, through the environment or the config file the server reads."""
        if env_name(key) in self.env:
            return True

        name = self.args[self.args.index("--config") + 1] if "--config" in self.args[:-1] else DEFAULT_CONFIG_FILE
        path = self.workdir / name
        pattern = rf"^\s*{re.escape(key)}\s*="
        return path.is_file() and re.search(pattern, path.read_text(errors="replace"), re.MULTILINE) is not None

    def occupy_port(self) -> int:
        """A port on HOST held by a listening socket of the harness until the scenario ends."""
        holder = socket.socket()
        holder.bind((HOST, 0))
        holder.listen()
        self._occupied.append(holder)
        return holder.getsockname()[1]

    def _spawn(self, env: dict[str, str]) -> int:
        if not os.path.exists(self.binary):
            raise ServerStartError(f"VTT binary not found at {self.binary}; run `make build`")

        self.log.append(f"--- starting {self.binary} {' '.join(self.args)} in {self.workdir}")
        since = self.log.mark()
        try:
            self.proc = subprocess.Popen(
                [self.binary, *self.args],
                cwd=self.workdir,
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                start_new_session=True,
            )
        except OSError as error:
            raise ServerStartError(f"could not execute the VTT binary at {self.binary} ({error.strerror})") from error
        assert self.proc.stdout is not None and self.proc.stderr is not None
        self._readers = [
            threading.Thread(target=self._drain, args=(self.proc.pid, self.proc.stdout, "stdout", self.stdout), daemon=True),
            threading.Thread(target=self._drain, args=(self.proc.pid, self.proc.stderr, "stderr", None), daemon=True),
        ]
        for reader in self._readers:
            reader.start()
        return since

    def ensure_started(self) -> None:
        if not self.running:
            self.start()

    def _drain(self, pid: int, stream: IO[bytes], name: str, also: LogBuffer | None) -> None:
        for raw in iter(stream.readline, b""):
            line = raw.decode("utf-8", errors="replace").rstrip("\n")
            self.log.append(line)
            if also is not None:
                also.append(line)
        self.log.append(f"--- process {pid} {name} closed")

    def _wait_ready(self, since: int) -> None:
        """Ready once this process holds the public listener and serves the landing page.

        A neighbour on the port, or a metrics listener on a colliding port, cannot pass for it.
        Readiness never reads the log, which `log_level` may silence.
        """
        assert self.proc is not None
        deadline = time.monotonic() + float(os.environ.get("VTT_START_TIMEOUT", START_TIMEOUT_SECONDS))

        while time.monotonic() < deadline:
            if self.proc.poll() is not None:
                self._join_reader()
                ports = [port for port in (self.port, self.metrics_port) if port is not None]
                taken = self.log.find(CANNOT_LISTEN, since) is not None or any(port_in_use(port) for port in ports)
                error = PortTaken if taken else ServerStartError
                raise error(f"server exited early with status {self.proc.returncode}:\n{self.output}")
            if self.port is not None and self.port in listening_ports(self.proc.pid) and self._answers():
                return
            time.sleep(0.02)

        self.kill()
        raise ServerStartError(f"server not ready within the start timeout:\n{self.output}")

    def _answers(self) -> bool:
        try:
            connection = HTTPConnection(HOST, self.port, timeout=1)
            try:
                connection.request("GET", "/")
                return connection.getresponse().status == 200
            finally:
                connection.close()
        except (OSError, HTTPException):
            return False

    def _join_reader(self) -> None:
        for reader in self._readers:
            reader.join(timeout=2)

    def wait_for_exit(self, seconds: float = 5.0) -> int | None:
        """Wait for the process to exit; returns its status, or None if it is still running."""
        if self.proc is None:
            return None
        try:
            self.proc.wait(timeout=seconds)
        except subprocess.TimeoutExpired:
            return None
        self._join_reader()
        return self.proc.returncode

    def send_signal(self, sig: signal.Signals) -> None:
        assert self.running, "server is not running"
        assert self.proc is not None
        os.killpg(self.proc.pid, sig)

    def terminate(self) -> None:
        """Send SIGTERM without waiting."""
        self.send_signal(signal.SIGTERM)

    def stop(self, seconds: float = 5.0) -> int | None:
        """SIGTERM, then wait; escalates to SIGKILL if the process hangs. Returns the exit status."""
        if not self.running:
            return self.exit_code

        self.terminate()
        code = self.wait_for_exit(seconds)

        if code is None:
            self.kill()
            return None

        return code

    def kill(self) -> None:
        """SIGKILL the process group and reap it."""
        if self.proc is None:
            return
        try:
            os.killpg(self.proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        self.proc.wait()
        self._join_reader()

    def restart(self, *, hard: bool = False) -> None:
        """Stop (SIGTERM, or SIGKILL when `hard`) and start again on the same data directory and port."""
        if hard:
            self.kill()
        else:
            assert self.stop() is not None, f"graceful shutdown hung and needed SIGKILL:\n{self.output}"
        self.start()

    def close(self) -> None:
        """Always leaves no process behind."""
        self.kill()
        for holder in self._occupied:
            holder.close()
        self._occupied.clear()
