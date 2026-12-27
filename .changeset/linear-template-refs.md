---
"openapi-typesafe": patch
---

With `--path-params-as-types`, a document with many `$ref`s into paths that have path parameters
is generated faster. Each `$ref` now reads the characters of its path once. After that, its time
grows with the number of path branches it reaches times the logarithm of the number of its
segments, plus the number of its segments times the number of paths it may match, but not with the
number of all paths. Paths that differ only after a parameter inside one segment, such as
`/files/{name}.v1.{ext}` and `/files/{name}.v2.{ext}`, are each still checked against all the
others, which takes time that grows with the square of their number. With `--enum`, a schema whose
`allOf` has many inline items next to a `oneOf` is generated faster.
