---
"openapi-typesafe": patch
---

A value of the wrong kind in a path item, an operation or a component (`get:` without a value,
`parameters: [id]`, `operationId: 3`) fails with `SCHEMA_OBJECT_INVALID` and exit code `3`, and the
message names its place: `Expected an Operation Object, received null at #/paths/~1a/get`. Before, and
in openapi-typescript 7.13, it was a `TypeError` with a stack trace.
