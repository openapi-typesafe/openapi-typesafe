---
"openapi-typesafe": patch
---

With `--path-params-as-types`, a document with many `$ref`s into paths that have path parameters
no longer takes time that grows with the square of the number of paths, nor with the square of a
long path. Paths that differ only after a parameter inside one segment, such as
`/files/{name}.v1.{ext}` and `/files/{name}.v2.{ext}`, still do. With `--enum`, a schema whose
`allOf` has many inline items next to a `oneOf` is generated faster.
