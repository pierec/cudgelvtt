# 0019. Write floats as shortest round-trip text

- **Status:** Proposed
- **Date:** 2026-11-10

## Context

`core:encoding/json` writes every f64 in fixed notation with 16 decimals. Values with more significant digits lose precision (`0.30000000000000004` comes back as `0.3`) and small ones vanish (`1e-20` becomes `0`). That reaches op events, snapshots, `ops.payload`, and `objects.props`. The user decided that [OBJ-2]'s lossless round-trip covers wire and stored values, so the server must write each f64 as the shortest decimal text that parses back to the same f64. Matching JavaScript's Number toString is a convenience, not a requirement: clients parse the text, so any text that reads back to the same f64 meets [OBJ-2].

## Decision

A small package, `src/json_number`, registers a `json.User_Marshaler` for `f64` in an `@(init)` procedure. `web` and `store` import it for that side effect (`import _ "../json_number"`), so every `json.marshal` call in the process writes f64 the same way, including `http.respond_json`. `core` must not import it; `make check-arch` checks this.

The digits come from `strconv.write_float(…, 'e', -1, 64)`, which is Odin's port of Go's shortest formatting. The layout follows ECMAScript Number::toString: plain decimal for decimal exponents from -7 to 20 (`10`, `0.5`, `0.000001`, `100000000000000000000`), exponent form elsewhere (`1e-7`, `1e+21`, `5e-324`). Whole numbers therefore print as `10`, not `10.0`.

- Negative zero is written as `0`, as JSON.stringify writes it. The server already reads `-0` as integer zero, so writing `-0` would change the value across a restart.
- NaN and infinities are written as `null`, as JSON.stringify writes them, so the output stays valid JSON. Input validation already rejects them, so this should not happen.

Every value round-trips exactly; the unit tests check this bit for bit. The text usually matches Node's `String(value)` byte for byte, but not always. When two 17-digit candidates both parse back, `strconv.write_float` does not always pick the one nearer the exact value, as JavaScript and Python do. Review found 3 such values among about 280,000 sampled, all large integers near 2^58, such as 456125157261103168 written as `456125157261103160` where Node writes `456125157261103170`. Both texts parse to the same f64, so nothing is lost.

## Alternatives

- **A local copy of `core:encoding/json`'s marshaller with the float case changed.** This works, but it means keeping about 600 lines of library code in sync, only to change one `case`.
- **Changing call sites to pre-format numbers into strings or raw JSON.** This touches every wire and stored struct and is easy to miss when a field is added.
- **Registering the marshaller from `main`.** Unit tests in `web` and `store` would then marshal differently from the binary unless every test package remembered to register it.

## Consequences

- Every f64 that `web` and `store` write round-trips exactly, and numbers that are whole now print without a fraction. Rows written before this change still read back correctly, because the reader accepts both forms.
- The registry belongs to the whole process. Another package that registers an `f64` marshaller would trip the `@(init)` assert, and that is intentional.
- Revisit this if `core:encoding/json` gains a shortest-float option, or if we stop needing `-0` to read back as `0`.
