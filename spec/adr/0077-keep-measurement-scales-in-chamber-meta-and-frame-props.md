# 0077. Keep measurement scales in chamber meta and frame props

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

The ruler and size readouts read in squares or in a scale members set: so many feet to a square, so many miles to a hex step ([SCALE-1] to [SCALE-24]). A chamber holds a square scale and a hex scale for every member, and a frame may set its own of either, which the board shows in a legend ([SCALE-4], [SCALE-38]). Both must survive a reload, a snapshot and a server restart, and arrive as applied op events like the rest of the chamber's state. Chamber meta travels in the snapshot as `meta: {name, skull}` ([SYNC-2]) and in `meta` op patches ([OPS-7]), and is stored as key/value rows in the chamber's SQLite `meta` table (ADR 0048). Frame props travel and are stored as the object's props JSON ([OBJ-18]). Adding scales changes both the wire format and the storage format.

The core decides domain rules and storage keeps what it is given. A scale's amount must be positive and its unit short single-line text ([SCALE-7]), so the core has to be able to check both without guessing what a member meant. A member types a scale as one piece of text such as `1,5 m`; reading that text is the board's job ([SCALE-29]).

## Decision

A scale is a JSON object `{"amount": <number>, "unit": <string>}`.

- Chamber meta gains `square_scale` and `hex_scale`, each a scale or `null` when unset. A snapshot always carries both keys. A `meta` patch may list either; a scale sets it and `null` clears it ([SCALE-2], [SCALE-3]). This is the first op field that takes `null`.
- Frame props may carry `square_scale` and `hex_scale`, each a scale. Omitted means the frame sets none and follows the chamber; there is no `null` in props, since an `update` replaces props wholesale ([OPS-3b]).
- The core trims the unit, then refuses with `invalid_payload` an amount that is not positive, or a unit that is empty, longer than 16 characters, or holds a character a chamber name may not ([SCALE-6], [SCALE-7]). A non-number amount, a non-string unit, a missing or extra key and a non-finite number are already `invalid_payload` ([OPS-10o]).
- Storage writes `square_scale` and `hex_scale` rows in the `meta` table when a chamber is created and on every recorded meta change, holding the scale's JSON text, or the JSON text `null` when unset, since the table's `value` column refuses SQL NULL. A missing row reads as unset, so a chamber stored before this change loads with no scales and gains the rows on its next meta write. Frame scales are stored inside the frame's props JSON like any other prop.
- A frame's scale units count toward the chamber's estimated state bytes as prop strings ([MEM-1i]); chamber meta still does not count.

No dependency changes, and no dependency direction changes: the core owns the meta type, the props types and the checks; the web and store adapters map them.

## Alternatives

- **Text such as `"5 ft"`, parsed and checked by the core.** One readable string, and the empty string would clear it without `null`. Rejected: the same number grammar would live in Odin and TypeScript, with a canonical form (decimal mark, spaces, exponent notation) to specify and keep in step.
- **Text checked only for length and control characters, as the prototype stored it.** The cheapest. Rejected: a client could store a scale that every board silently ignores, and the rule that an amount is positive would live only in the browser.
- **Separate `amount` and `unit` fields in meta and props.** Avoids a nested object, but a patch could set one half without the other, and clearing would need two fields. Rejected.
- **Choosing the hex scale by the hex guide in force.** Rejected in the experiment: the ruler's first click clears a selected hex and the guide reverts to square ([UI-98e]), and two seats could read different numbers. The scale is chosen by what lies under the ruler's anchor instead ([SCALE-11]).

## Consequences

Scales are numbers on the wire like coordinates, so the core checks them without parsing text, and a decimal comma typed by a member never reaches the server. Clearing a chamber scale needs `null` in a `meta` patch, which the op parser must accept for these two fields only. Old chambers open with no scales, which the store and core unit tests cover, since a black-box scenario cannot remove rows from stored chamber data. Revisit this record if a scale ever needs more than an amount and a unit, such as a conversion between units or a per-member preference.
