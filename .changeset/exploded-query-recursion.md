---
"openapi-typesafe": patch
---

`--fix exploded-query-objects` no longer fails with `SCHEMA_TOO_DEEP` for a query
parameter whose schema is a composition that holds itself (`Filter: { oneOf: [{ $ref: Filter }, …] }`).
Such a parameter keeps its own key in `query`.
