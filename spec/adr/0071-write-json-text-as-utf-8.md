# 0071. Write JSON text as UTF-8

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

The server writes every string through one JSON string writer. It serves every event (snapshot, op, presence, beckon), every JSON response, and the op log's `payload` and the objects' `props` rows in storage. The writer matches Odin's stock marshaller byte for byte. It writes printable ASCII and U+00A1 to U+00FF, except the soft hyphen, as they are. It writes `"` and `\` with a backslash, and `\b`, `\f`, `\n`, `\r` and `\t` in their short forms. Every other character becomes a six-byte `\u` escape, and a character outside the BMP becomes a twelve-byte surrogate pair. A byte that is not UTF-8 becomes `\xNN`, which is not JSON.

Measured against the UTF-8 bytes the chamber's state estimate counts ([MEM-1i]):

| Text | UTF-8 bytes | Written | Ratio |
|---|---|---|---|
| English, German | 247, 241 | same | 1.00 |
| French | 242 | 256 | 1.06 |
| English with typographic quotes | 210 | 243 | 1.16 |
| Polish | 250 | 330 | 1.32 |
| Emoji-heavy | 121 | 216 | 1.79 |
| Japanese, Chinese | 288, 204 | 576, 408 | 2.00 |
| Arabic | 116 | 298 | 2.57 |
| Russian | 359 | 1003 | 2.79 |
| Quotes, backslashes, line breaks and tabs | 153 | 177 | 1.16 |
| U+0001 or DEL, repeated | 1000 | 6000 | 6.00 |

For 100 short notes with their real envelopes, a Russian render shrinks 55% under UTF-8, CJK and Arabic 35 to 39%, emoji 24%, Polish 16%, and English with typographic quotes 8%. German, plain English and ASCII-escape-heavy text do not change.

The client already sends raw UTF-8, so a 256 KiB op of Cyrillic came back as about 750 KiB. ADR 0068 left open that a snapshot re-escapes text, so a join holds more than the "about twice its chamber's state" that ADR 0067 assumed. A chamber of Cyrillic notes at the 16 MiB quota rendered a snapshot of about 44 MiB.

Every string reaching the writer is valid UTF-8 without surrogates. JSON bodies pass a strict reading ([OPS-10o]) and Odin's decoder, and Odin's reader replaces any surrogate or bad byte with U+FFFD, for stored rows too. Only the raw TEXT columns that hold the chamber name and an object's `id` and `parent` reach the writer without that reader, so only a hand-edited database can put bad bytes there.

## Decision

- JSON the server sends writes each character as its UTF-8 bytes ([API-13]). It escapes `"` and `\`, the control characters U+0000 to U+001F and U+007F to U+009F, and the line and paragraph separators U+2028 and U+2029 ([API-13b]). `\b`, `\t`, `\n`, `\f` and `\r` keep their short forms, and every other escaped character takes `\u` and four hex digits.
- DEL, the C1 controls and the separators are escaped beyond what JSON requires. This is the same set the log writer treats specially ([CONF-4b]). It costs ordinary text nothing. It keeps 8-bit terminal controls such as U+009B (CSI) and U+009D (OSC) out of a terminal where an operator reads a chamber's database or a captured stream. It also keeps U+0085, U+2028 and U+2029 away from tools that split lines on them, such as Python's `str.splitlines`.
- A byte that is not UTF-8 is written as U+FFFD, so the output is always JSON. This has no spec statement, since no request can produce such a byte. Odin unit tests cover it.
- The one writer keeps serving events, responses and storage. There is no migration: rows written before stay escaped and read as before, and the reader already reads raw UTF-8, so a downgraded binary reads new rows.
- Headers do not change. The client decodes `fetch` bodies and the event stream as UTF-8 whatever they declare, `application/json` has no charset parameter, `text/event-stream` is always UTF-8, and browsers sniff neither type into HTML.

## Alternatives

- **Escape only what JSON requires.** Every rendering would then be no larger than the smallest valid JSON for the same text. But raw C1 controls would reach terminals and raw separators would reach line-splitting tools. Text of U+0001 still renders at six bytes for one, so the worst case would not improve.
- **Also escape bidi and invisible characters** (U+200B to U+200F, U+202A to U+202E, U+2060 to U+2069, U+FEFF, U+00AD). The board shows the decoded text either way, so this protects no member. It costs right-to-left text on every direction mark, and a list of such characters is never complete.
- **Keep today's escaping.** Non-Latin text would keep costing 1.3 to 2.8 times its size on the wire, on disk, and in every join's memory.
- **Compress responses and the stream.** Compression would shrink escaped text further, but each subscriber would need its own compressor state, which works against frames shared across subscribers ([ARCH-14]). It would also add a length side channel on a stream that mixes members' text. A reverse proxy can compress if an operator wants it.
- **Refuse or strip control characters in text.** This would bound the remaining six-for-one case. It changes which ops are accepted and how pasted text is handled, so it is left to a separate change.

## Consequences

- Text in any script travels, renders and is stored at about its UTF-8 size. Rendering non-Latin text should also be cheaper, since it goes out in runs rather than one escape at a time; this is unmeasured.
- No bound gets looser. [MEM-1b] counts the incoming body, [MEM-1h] counts in-memory UTF-8, and the stream's 1 MiB backlog and op event cap ([SYNC-9], [SYNC-9c]) count rendered bytes. More text now fits under each of them, in the same bytes.
- A join's memory drops back toward about twice its chamber's state for real text: about 32 MiB for a full chamber of Cyrillic notes, down from about 60 MiB. Text made of control characters still renders at six bytes for one, up to about seven times the state per join. The §MEM note now says so.
- Raw bidi and invisible characters reach anyone reading raw bytes. Display names accept them, which allows name spoofing; that is unrelated to the writer and left open.
- Revisit if a consumer appears that reads the bytes rather than the JSON, such as JSON embedded in a page or a script, or a line-oriented export.
