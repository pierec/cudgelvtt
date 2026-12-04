# 0066. Negotiate HTML error pages by Accept

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

Until v0.109, every error response carried the JSON body `{error: "<code>"}` with the status [API-4]'s table gives its code, and a storage failure answered 500 with no body. A browser that navigated to a missing path, or to a chamber that does not exist or was removed by its operator, showed raw JSON, and a chamber that failed to load showed the browser's own error screen. The product's own requests never need anything else: the client's fetches send `Accept: */*`, its event stream `text/event-stream`, and the acceptance suite `*/*`.

An experiment (`/experiment error-pages`) built a threshold-style page for these cases. The user chose to serve it to browsers for the two 404 codes and for 500, with one page for both 404 codes, and to keep JSON for everything else. This changes the error wire format of [API-4] for some requests, so the rule that picks the body needs a record.

## Decision

On the public listener, a 404 or a 500 answering a request that accepts HTML is the matching error page, served as `text/html` through the same page headers as the threshold pages; every other error keeps its JSON body, or its empty body for a 500 ([API-12], [API-12b]). A request accepts HTML when its `Accept` header lists the media type `text/html`, in any letter case and with any parameters, at a quality other than 0. `*/*`, `text/*` and every other media type do not count, and `text/html` listed at any non-zero quality counts even when another type is preferred.

[API-4] now gives each code its status and leaves the body to [API-12]. Route statements such as [CHAM-6c], [API-7] and [CONF-5c] keep naming a status and a code; the HTML body does not carry the code, so a browser sees the status and the page. The metrics listener keeps its 404 ([CONF-5b]): it serves no `/static/` assets, so the page would arrive without its stylesheet, and it is not member-facing.

Every error response the rule may serve either way carries `Vary: Accept`, so a caching proxy keeps the two bodies apart; this is code and unit tests, not spec. A 500 page keeps `connection: close`: httpd writes the length and the whole body, then drains any unread request body before closing, so the page arrives intact.

## Alternatives

- **Fetch metadata (`Sec-Fetch-Dest: document`).** It names a top-level navigation exactly, but browsers send it only to secure origins, and a self-hosted server reached over plain http on a LAN would never see it. Rejected.
- **Route shape (HTML for page routes, JSON for API routes).** `/c/{id}` mixes page and API routes ([CHAM-6c]), and the rule would duplicate the route table's knowledge and misjudge a browser opening an asset or image URL. Rejected in the experiment.
- **HTML for every GET.** It would answer asset, image, event-stream and metrics requests with a page. Rejected in the experiment.
- **Full proactive negotiation weighing `text/html` against `application/json` by quality.** Textbook, but more code and spec for the same result with every real client. Rejected.
- **Ignore the quality.** Simplest, but `text/html;q=0` explicitly refuses HTML (RFC 9110), and a client that sends it would get the page. Rejected for a few lines of parsing.
- **HTML for every error code.** Wider spec and copy surface for errors a browser navigation does not reach; a native submission of a threshold form is refused as `invalid_payload` before any other check. Left for later.

## Consequences

The web adapter decides the body in one place for 404 and 500; the core and storage port do not change, and the client and the suite keep their JSON. A browser that opens a missing `/static/` or upload URL directly gets the page, while the browser's own asset and image loads stay JSON. A 500 that does not answer HTML keeps its empty body, which no statement names. Revisit this record if another error code gets a page, if the metrics listener ever serves pages, or if the product starts serving HTML to its own fetches.
