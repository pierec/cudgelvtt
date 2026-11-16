"""A member's cookies, kept by hand so the test controls exactly what the server is sent.

Nothing is dropped for expiry or `Secure`: a scenario about an expired or tampered session
must put that cookie on the wire and let the server's validation reject it.
"""

import time
from dataclasses import dataclass, field


@dataclass
class StoredCookie:
    name: str
    value: str
    path: str
    attributes: dict[str, str] = field(default_factory=dict)
    expires_at: float | None = None

    def covers(self, request_path: str) -> bool:
        return request_path == self.path or request_path.startswith(self.path.rstrip("/") + "/")


def default_path(request_path: str) -> str:
    directory = request_path.split("?")[0].rsplit("/", 1)[0]
    return directory or "/"


def parse_set_cookie(header: str, request_path: str) -> StoredCookie:
    first, *rest = (part.strip() for part in header.split(";"))
    name, _, value = first.partition("=")
    attributes: dict[str, str] = {}
    for part in rest:
        key, _, attribute = part.partition("=")
        attributes[key.strip().lower()] = attribute.strip()

    expires_at = time.time() + int(attributes["max-age"]) if attributes.get("max-age", "").lstrip("-").isdigit() else None
    return StoredCookie(name.strip(), value, attributes.get("path", default_path(request_path)), attributes, expires_at)


class CookieStore:
    def __init__(self) -> None:
        self.cookies: list[StoredCookie] = []
        self.issued: list[str] = []

    def store(self, set_cookie_headers: list[str], request_path: str) -> None:
        for header in set_cookie_headers:
            cookie = parse_set_cookie(header, request_path)
            self.issued.append(cookie.value)
            self.cookies = [c for c in self.cookies if (c.name, c.path) != (cookie.name, cookie.path)]
            if cookie.attributes.get("max-age") != "0":
                self.cookies.append(cookie)

    def header(self, request_path: str) -> str:
        path = request_path.split("?")[0]
        return "; ".join(f"{c.name}={c.value}" for c in self.cookies if c.covers(path))

    def for_path(self, request_path: str) -> list[StoredCookie]:
        return [c for c in self.cookies if c.covers(request_path.split("?")[0])]

    def forget(self) -> None:
        """The missing-cookie case."""
        self.cookies.clear()

    def tamper(self) -> None:
        """The tampered-cookie case: the last character of every value is changed."""
        for cookie in self.cookies:
            last = cookie.value[-1]
            cookie.value = cookie.value[:-1] + ("A" if last != "A" else "B")

    def rebind(self, from_id: str, to_id: str) -> None:
        """The other-chamber case: present cookies issued for `from_id` under `to_id`'s name and path."""
        for cookie in self.cookies:
            cookie.name = cookie.name.replace(from_id, to_id)
            cookie.path = cookie.path.replace(from_id, to_id)
