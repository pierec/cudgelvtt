# 0001. Keep odin-http as the transport, pinned, with dependencies fetched by commit and hash

- **Status:** Superseded by 0020
- **Date:** 2026-11-09

## Context

M0 had to establish whether `laytan/odin-http` can carry SSE, with hand-rolled HTTP/1.1 over `core:net` as the fallback. Third-party sources also need a reproducible home, because the product ships as one binary built from known inputs.

The spike built the library unchanged on Odin `dev-2026-10:84bc3fc21`, at commit `fac113fbd828aad3d71479a534b5de4358b6a07b`. Its server package needs no OpenSSL; only its `client` package does, and we do not import that.

Its streaming API does not stream: `response_writer_init` appends to an in-memory buffer that is sent only on close. SSE therefore cannot use the public writer (see 0002).

## Decision

Keep odin-http for routing, parsing, and ordinary responses. Do not fall back to `core:net`: the fallback was for a transport that cannot deliver in time, and measured transport cost is about 2 ms.

`tools/fetch_deps.py` (`make deps`) checks the exact compiler version and fetches sources into the git-ignored `deps/`: odin-http by commit, the SQLite amalgamation by SHA3-256. Odin code imports the library through `-collection:deps=deps`.

## Alternatives

- **Hand-rolled HTTP/1.1 over `core:net`.** Full control of the socket, but we would own request parsing and body handling to gain only the streaming seam, which is a few lines.
- **Vendor the sources in the repository.** Builds offline, at the price of about 10 MB of generated C in history. Easy to switch to later.
- **Git submodules.** Covers odin-http but not SQLite, which has no git repository to pin.

## Consequences

The first build needs network access. The pinned compiler is a hard check, so upgrading Odin means editing one constant and re-running the probe. The library's nbio dependency lives in the compiler's `core:`, so compiler upgrades can affect the transport.
