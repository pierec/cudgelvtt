# 0061. Gate chamber creation with an operator danake

- **Status:** Proposed
- **Date:** 2026-11-28

## Context

Anyone who can reach a cudgelvtt server can create chambers ([CHAM-1]). That suits a server shared among friends. It does not suit an operator who wants to put the server where the wider public can reach it, to let players join from anywhere, without also letting anyone open chambers and spend the operator's disk. Joining has to stay as easy as it is now, and a server with no config has to behave as it does today ([CONF-1]).

An `/experiment` tried two gates: an operator-set token, and a single-use token sent by email. The email gate needs a second server-wide storage file, a mail command run as a child process, rate limits, and fixes for a timing side channel. It is deferred to its own change. This record covers the operator-set token only, called a **danake**: a sibling of the obol, the coin for the ferryman (spec v0.94).

## Decision

- `creation.mode` is `free` (the default) or `danake`. `creation.danake` holds the operator's danake. Both work in the config file and as `VTT_*` variables, like every other key ([CONF-8], [CONF-3]).
- Wire format:
  - `POST /chambers` takes `{name?, danake?}` ([API-8]).
  - In the `danake` mode, a missing or wrong danake is 403 `invalid_danake` ([CHAM-1e], [API-4]). Both cases get the same answer, as with `invalid_obol`, so a prober learns nothing from it and the client has one path to take.
  - A `danake` that is not a string is 400 `invalid_payload` in every mode ([CHAM-1h]).
  - In the `free` mode, a string `danake` is ignored ([CHAM-1g]). A page loaded while the server was gated still works after the operator switches back.
- Comparison ignores case, hyphens and whitespace, as obol comparison does ([CHAM-1f]). The canonical forms are compared in constant time over their SHA-256 digests, so the response time does not depend on how much of a guess was right.
- At startup, a `creation.danake` with 1 to 7 characters after canonicalising stops the server and names the key, in every mode. In the `danake` mode, an empty one does too ([CONF-8b]). `creation.danake` is in effect only in the `danake` mode, as the [CONF-3] table's "In effect when" column records. Set in the `free` mode, it has no effect but its value is still checked ([CONF-2c], [CONF-3]). That is the server's general policy for every dependent key, `metrics.host` and `metrics.port` included, and it will cover the email keys still to come. A typo is caught at startup, before the key matters. The server logs a warn line naming a set key that has no effect, never its value.
- The operator's danake stays in configuration and in memory. Nothing writes it to the data directory, logs it, or puts it in a response ([CHAM-1i], [CHAM-1j]).
- Page contract: the server renders the creation mode into the landing page, and the landing script uses it to decide what "Open a New Chamber" does. In free mode, the page's visible DOM is unchanged. In danake mode, the button swaps in a "Pay the Ferryman" step ([UI-86] to [UI-86e]).
- No new storage, no new package, and no change to the core's persistence port. The check sits next to `create_chamber`, with the policy supplied from config ([ARCH-9]).
- `POST /chambers` gets no rate limiting against online guessing, just as ops get none: a reverse proxy handles that (§GOAL non-goals). An operator who exposes a danake-mode server should rate-limit `POST /chambers` at the proxy and choose a danake longer than the minimum.

## Alternatives

- **Gate `POST /chambers` at the reverse proxy with basic auth.** This needs no code. But the browser's own auth prompt does not fit the landing page, and free and gated servers would look the same until the prompt appears.
- **Ship the danake and email gates together.** The email gate adds a storage file and schema, a mail command dependency, a new package and its dependency rule, process handling and a timing question. Bundling them would hold back the simple gate. The `creation.mode` enum can gain `email` later without breaking anything.
- **Restrict the operator's danake to the [CHAM-2] alphabet, at 10 or more characters.** That gives a predictable strength floor, but operators would have to invent a token in an unfamiliar alphabet. The server cannot generate one and show it without breaking the never-log rule.
- **Refuse a danake in free mode, or refuse startup when `creation.danake` is set in free mode.** This would catch a misconfiguration, but it breaks pages that were loaded under danake mode. The user also chose the general policy that a dependent key not in effect is accepted and validated, but has no effect.
- **Skip checking keys that are not in effect.** That would let an operator stage settings for a feature that is switched off. But a typo would surface only on the day the feature is switched on, so it lost.
- **A separate error code for a missing danake (400).** More precise, but it gives the client two paths to the same visible outcome, and it tells a prober which case it hit.

## Consequences

- An operator can open the server to the public with two config lines. Members join exactly as before, and chambers created earlier are untouched.
- The danake is a shared secret. Changing it takes a restart, and anyone who knows it can create chambers until it is changed. Revoking or rotating it without a restart is out of scope.
- An operator who sets `creation.danake` but forgets `creation.mode = danake` runs a free server, warned only by the log line naming the key that has no effect ([CONF-3]). The landing page shows which mode is in effect: free mode shows no "Pay the Ferryman" step.
- The `danake` field and `invalid_danake` are part of the wire. A future email mode reuses both, adding its own route and codes in a new record.
- Revisit this if online guessing proves to be a problem in practice, which would argue for a built-in limit on `POST /chambers`, or if operators need several danakes or ones they can revoke.
