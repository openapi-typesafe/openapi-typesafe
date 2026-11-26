---
"openapi-typesafe": patch
---

With `--path-params-as-types`, a document with many `$ref`s into paths that have path parameters
no longer takes time that grows with the square of the number of paths. With `--enum`, a schema
whose `allOf` has many inline items next to a `oneOf` is generated faster.
