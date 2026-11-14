# 0032. Rename the feature object kind to POI

- **Status:** Accepted
- **Date:** 2026-11-14

## Context

ADR 0030 introduced `feature` as a small labelled marker such as a door or statue. The name reads as a software word ("a feature of the app") rather than something on a map, and the user finds it confusing. The term is everywhere: the spec's §TERM, the object kind on the wire (`"kind": "feature"`), the `kind` column in each chamber's SQLite `objects` table, and the Odin and TypeScript types.

## Decision

Rename the concept to **POI** (point of interest) everywhere, not only on the tool button:

- The object kind on the wire and in storage is `poi` ([OBJ-6], [OBJ-15]).
- Odin `Object_Kind.feature` becomes `.poi` and `Feature_Props` becomes `Poi_Props`. The TypeScript types, constructors and tool ids follow.
- `MODEL_VERSION` goes from 4 to 5. Loading does not check it (databases carry no compatibility promise before v1), so a stored `feature` row simply no longer loads.

## Alternatives

- **Rename the tool and the wording only, and keep `feature` on the wire and in storage.** No format change, but the domain language and the code would disagree. The project names code after §TERM, so every reader would have to carry the mapping.
- **Accept both kinds on load and write only `poi`.** That is migration code for data that has no compatibility promise before v1.

## Consequences

- **No migration.** Stored chambers holding features are dev data and are not migrated, as in ADR 0030.
- The domain, the wire and the UI share one word again. Gherkin files keep the word "feature" only as the Gherkin keyword.
- **Reconsider** if a deployed chamber with features must survive. A one-off `UPDATE objects SET kind = 'poi' WHERE kind = 'feature'` and the matching rewrite of op payloads would do it.
