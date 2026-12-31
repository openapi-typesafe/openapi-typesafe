---
"openapi-typesafe": patch
---

A value of the wrong kind in the document (`parameters: [id]`, `operationId: 3`, `allOf: 3`,
`application/json:` without a value) fails with `SCHEMA_OBJECT_INVALID` and exit code `3`, and the
message names its place: `Expected a string, received number at #/paths/~1a/get/operationId`. Before,
and in openapi-typescript 7.13, most of these were a `TypeError` with a stack trace. A `$ref` to a
parameter of a path whose `name` has no value no longer fails either.
