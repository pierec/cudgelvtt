# 0073. Refuse cross-origin writes by Fetch Metadata, then Origin

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

A security audit found that a page on a sibling subdomain can write to a chamber as any member who visits it. The session cookie is `SameSite=Lax` ([CHAM-4b]), which keeps it off requests from other sites, but `evil.example.com` and `vtt.example.com` are the same site, and so are two ports of one host. Nothing checked where a write came from, and the JSON routes parsed any body whatever its `Content-Type`, so a `no-cors` fetch or a `text/plain` form could post ops, renames, beckons and images with the member's cookie. Seqs count up from 1 and a revert needs no authorship ([OPS-16]), so such a page could undo recent work wholesale. `POST /join` could sign the visitor into the page's own chamber.

The fix has to respect several constraints:

- The server runs with no configuration ([CONF-1]); `public_base_url` is optional free text and empty by default, so the server cannot require a configured origin.
- Browsers send Fetch Metadata only to secure origins, HTTPS and localhost (ADR 0066); a plain-http server on a LAN sees only `Origin`.
- nginx's default `proxy_pass` rewrites `Host` to the upstream address; Caddy keeps it.
- A same-origin POST from a page whose referrer policy is `no-referrer`, which some proxy hardening guides set, carries `Origin: null`.
- Curl, scripts and the `@http` suite send neither header, and carry no visitor's cookie.

## Decision

Every request whose method is neither `GET` nor `HEAD` passes an origin check before routing, the chamber, the session or the body is judged ([API-14] to [API-14g]), following Go 1.25's `net/http.CrossOriginProtection`:

1. When `Sec-Fetch-Site` is present, it alone decides: `same-origin` and `none` pass; `same-site`, `cross-site` and anything else are refused.
2. Otherwise, when `Origin` is present, it passes only when what follows its `://` equals the request's `Host`, ignoring case, or when it equals `public_base_url` up to the first `/` after its `://`, ignoring case. `null` matches neither.
3. A request with neither header passes.

A refusal is 403 `cross_origin`, applies nothing, and leaves the connection to close as any refusal before the body does ([MEM-5d]).

As a second, independent layer, the six JSON routes require `Content-Type: application/json`, compared ignoring case and parameters, and refuse anything else with 415 `unsupported_media_type`, after the session check and before the body is read ([API-15] to [API-15d]). No page can send that type to another origin without a CORS preflight, which the server never grants. `POST /c/{id}/img` keeps taking any declared type ([API-5]).

There is no key to widen or turn off the check: the server grants no CORS and pages forbid framing, so no legitimate cross-origin browser client exists.

## Alternatives

- **An exact configured origin, required.** Matches the audit's wording, but contradicts [CONF-1], refuses a second hostname, and with `public_base_url` empty would refuse every write behind nginx's default proxy.
- **Both headers must pass when present.** Strictly stronger on paper, but a `no-referrer` policy then refuses every same-origin write, and a `Host`-rewriting proxy refuses every write even from browsers that send Fetch Metadata.
- **Fetch Metadata alone.** Leaves plain-http servers, which browsers send no Fetch Metadata, unprotected.
- **The content type alone.** Covers the JSON routes through CORS preflight, but not image uploads, and leans on the browser's preflight rules as the only defense.
- **CSRF tokens (synchronizer or double-submit).** Need server state or a client change on every write, and a sibling subdomain can toss a cookie, which weakens double-submit.
- **`SameSite=Strict`.** Does not separate sibling subdomains: they are the same site.
- **The `__Host-` cookie prefix.** Requires `Path=/`, while each session cookie is scoped to its chamber's path.
- **Refusing writes that carry no `Origin`.** Breaks curl, scripts and the test client for no gain, since they carry no visitor's cookie.
- **An `allowed_origins` key.** Configuration for a client that does not exist.

## Consequences

Sibling subdomains and other ports of the server's host can no longer write through a visitor's browser, and login CSRF through the join routes ends. The board and landing page already send what passes, so no client changes.

A script that posts JSON with `curl -d`, which declares form data, now gets 415 and must declare `application/json`. A plain-http server behind a proxy that rewrites `Host`, and an HTTPS one serving browsers without Fetch Metadata behind such a proxy, refuse writes until the proxy forwards `Host` or `public_base_url` is set. A proxy that sets `Referrer-Policy: no-referrer` in front of a plain-http server breaks writes.

On the `Host` path the scheme is not compared; exploiting that needs an attacker able to serve the same host over the other scheme, who already holds the network path. A browser that sends neither header can still forge an image upload. Reads, including the event stream, stay unchecked, so a sibling page can still show a member as present and hold one of the chamber's stream slots ([MEM-1e]) while it stays open.

Revisit if a legitimate cross-origin client appears, or if reads need the same protection.
